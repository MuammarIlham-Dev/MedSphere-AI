#include "aegis_retriever.hpp"
#include "aegis_retriever_ffi.h"

#include <algorithm>
#include <cctype>
#include <cmath>
#include <cstring>
#include <filesystem>
#include <fstream>
#include <mutex>
#include <queue>
#include <unordered_set>

namespace aegis {

namespace {

const std::unordered_set<std::string> &stop_words() {
    static const std::unordered_set<std::string> sw = {
        "a", "an", "and", "are", "as", "at", "be", "by", "for", "from",
        "has", "have", "had", "he", "in", "is", "it", "its", "of", "on", "or",
        "that", "the", "to", "was", "were", "will", "with", "this", "these", "those",
        "what", "how", "why", "when", "where", "which", "who", "whom", "whose",
        "does", "do", "did", "can", "could", "would", "should", "about", "around",
        "into", "over", "under", "between", "tell", "me", "please"
    };
    return sw;
}

char *c_strdup(const std::string &s) {
    char *p = static_cast<char *>(std::malloc(s.size() + 1));
    if (!p) return nullptr;
    std::memcpy(p, s.data(), s.size());
    p[s.size()] = '\0';
    return p;
}

void write_str(std::ofstream &os, const std::string &s) {
    uint32_t n = static_cast<uint32_t>(s.size());
    os.write(reinterpret_cast<const char *>(&n), sizeof(n));
    if (n > 0) os.write(s.data(), static_cast<std::streamsize>(n));
}

bool read_str(std::ifstream &is, std::string &s) {
    uint32_t n = 0;
    if (!is.read(reinterpret_cast<char *>(&n), sizeof(n))) return false;
    s.resize(n);
    if (n > 0 && !is.read(s.data(), static_cast<std::streamsize>(n))) return false;
    return true;
}

} /* namespace */

HybridRetriever::HybridRetriever(size_t dim, size_t hnsw_m, size_t ef_construction)
    : dim_(dim),
      hnsw_m_(hnsw_m < 4 ? 4 : hnsw_m),
      ef_construction_(ef_construction < 16 ? 16 : ef_construction),
      rng_(0xAE615A6ULL) {}

float HybridRetriever::dot_product(const float *a, const float *b, size_t n) {
    float acc = 0.0f;
    for (size_t i = 0; i < n; ++i) {
        acc += a[i] * b[i];
    }
    return acc;
}

std::vector<float> HybridRetriever::normalize_vec(const float *v, size_t n) {
    std::vector<float> out(n, 0.0f);
    if (!v || n == 0) return out;
    float norm_sq = dot_product(v, v, n);
    if (norm_sq <= 1e-12f) return out;
    float inv = 1.0f / std::sqrt(norm_sq);
    for (size_t i = 0; i < n; ++i) {
        out[i] = v[i] * inv;
    }
    return out;
}

std::vector<std::string> HybridRetriever::tokenize(const std::string &text) {
    std::vector<std::string> tokens;
    std::string cur;
    cur.reserve(32);
    const auto &sw = stop_words();

    auto flush = [&]() {
        if (cur.size() >= 2 && sw.find(cur) == sw.end()) {
            tokens.push_back(cur);
        }
        cur.clear();
    };

    for (unsigned char ch : text) {
        if (std::isalnum(ch) || ch == '_' || ch == '-' || ch >= 0x80) {
            cur.push_back(static_cast<char>(std::tolower(ch)));
        } else {
            flush();
        }
    }
    flush();
    return tokens;
}

int HybridRetriever::sample_level() {
    std::uniform_real_distribution<double> dist(1e-9, 1.0);
    double ml = 1.0 / std::log(static_cast<double>(hnsw_m_));
    return static_cast<int>(-std::log(dist(rng_)) * ml);
}

std::vector<std::pair<float, uint32_t>> HybridRetriever::search_layer(
    const std::vector<float> &q,
    uint32_t ep,
    size_t ef,
    int layer
) const {
    using Pair = std::pair<float, uint32_t>;
    /* max-heap for candidates (highest similarity first) */
    std::priority_queue<Pair> candidates;
    /* min-heap for top-ef results (lowest similarity at top for eviction) */
    std::priority_queue<Pair, std::vector<Pair>, std::greater<Pair>> results;
    std::vector<uint8_t> visited(nodes_.size(), 0);

    float ep_sim = dot_product(q.data(), nodes_[ep].norm_vec.data(), dim_);
    visited[ep] = 1;
    candidates.push({ep_sim, ep});
    results.push({ep_sim, ep});

    const size_t max_evals = std::max<size_t>(ef * 10, 256);
    size_t evals = 0;
    while (!candidates.empty() && evals < max_evals) {
        auto [c_sim, c_id] = candidates.top();
        candidates.pop();
        ++evals;

        float worst_res = results.top().first;
        if (c_sim < worst_res && results.size() >= ef) {
            break;
        }

        if (layer < static_cast<int>(nodes_[c_id].neighbors.size())) {
            for (uint32_t nb : nodes_[c_id].neighbors[static_cast<size_t>(layer)]) {
                if (visited[nb]) continue;
                visited[nb] = 1;
                float sim = dot_product(q.data(), nodes_[nb].norm_vec.data(), dim_);
                if (results.size() < ef || sim > results.top().first) {
                    candidates.push({sim, nb});
                    results.push({sim, nb});
                    if (results.size() > ef) {
                        results.pop();
                    }
                }
            }
        }
    }

    std::vector<Pair> out;
    out.reserve(results.size());
    while (!results.empty()) {
        out.push_back(results.top());
        results.pop();
    }
    std::sort(out.begin(), out.end(), [](const Pair &a, const Pair &b) {
        return a.first > b.first;
    });
    return out;
}

void HybridRetriever::link_hnsw_node(uint32_t node_idx) {
    ChunkRecord &rec = nodes_[node_idx];
    if (entry_point_ < 0) {
        entry_point_ = static_cast<int32_t>(node_idx);
        max_level_ = rec.level;
        return;
    }

    uint32_t curr = static_cast<uint32_t>(entry_point_);
    float curr_sim = dot_product(rec.norm_vec.data(), nodes_[curr].norm_vec.data(), dim_);

    /* Greedy descent from max_level_ down to rec.level + 1 */
    for (int l = max_level_; l > rec.level; --l) {
        bool improved = true;
        while (improved) {
            improved = false;
            if (l < static_cast<int>(nodes_[curr].neighbors.size())) {
                for (uint32_t nb : nodes_[curr].neighbors[static_cast<size_t>(l)]) {
                    float sim = dot_product(rec.norm_vec.data(), nodes_[nb].norm_vec.data(), dim_);
                    if (sim > curr_sim) {
                        curr_sim = sim;
                        curr = nb;
                        improved = true;
                    }
                }
            }
        }
    }

    int top_connect = std::min(rec.level, max_level_);
    for (int l = top_connect; l >= 0; --l) {
        auto found = search_layer(rec.norm_vec, curr, ef_construction_, l);
        size_t max_conn = (l == 0) ? (hnsw_m_ * 2) : hnsw_m_;
        size_t take = std::min(max_conn, found.size());

        auto &my_nbs = nodes_[node_idx].neighbors[static_cast<size_t>(l)];
        my_nbs.reserve(take);
        for (size_t i = 0; i < take; ++i) {
            uint32_t nb = found[i].second;
            if (nb == node_idx) continue;
            my_nbs.push_back(nb);

            auto &nb_list = nodes_[nb].neighbors[static_cast<size_t>(l)];
            if (std::find(nb_list.begin(), nb_list.end(), node_idx) == nb_list.end()) {
                nb_list.push_back(node_idx);
            }
            if (nb_list.size() > max_conn) {
                /* Precompute similarities once (O(M)) instead of inside comparator (O(M log M)) */
                std::vector<std::pair<float, uint32_t>> scored;
                scored.reserve(nb_list.size());
                for (uint32_t id : nb_list) {
                    scored.push_back({dot_product(nodes_[nb].norm_vec.data(), nodes_[id].norm_vec.data(), dim_), id});
                }
                std::sort(scored.begin(), scored.end(), [](const auto &a, const auto &b) {
                    return a.first > b.first;
                });
                nb_list.clear();
                for (size_t k = 0; k < max_conn; ++k) {
                    nb_list.push_back(scored[k].second);
                }
            }
        }
        if (!found.empty()) {
            curr = found[0].second;
        }
    }

    if (rec.level > max_level_) {
        max_level_ = rec.level;
        entry_point_ = static_cast<int32_t>(node_idx);
    }
}

bool HybridRetriever::upsert(
    const std::string &dataset_id,
    uint64_t chunk_id,
    const std::string &source_id,
    const std::string &section_path,
    const std::string &text,
    size_t start_byte,
    size_t end_byte,
    const float *vector,
    size_t dim
) {
    if (dataset_id.empty() || dim != dim_) return false;

    pending_writers_.fetch_add(1, std::memory_order_release);
    std::unique_lock<std::shared_mutex> lock(mutex_);
    struct WriterGuard {
        std::atomic<uint32_t> &pw;
        ~WriterGuard() { pw.fetch_sub(1, std::memory_order_release); }
    } wg{pending_writers_};

    auto &ds_map = dataset_lookup_[dataset_id];
    auto it = ds_map.find(chunk_id);
    if (it != ds_map.end()) {
        /* Update existing record in place */
        ChunkRecord &existing = nodes_[it->second];
        existing.source_id = source_id;
        existing.section_path = section_path;
        existing.text = text;
        existing.start_byte = start_byte;
        existing.end_byte = end_byte;
        if (vector) {
            existing.norm_vec = normalize_vec(vector, dim_);
        }
        return true;
    }

    uint32_t node_idx = static_cast<uint32_t>(nodes_.size());
    ChunkRecord rec;
    rec.chunk_id = chunk_id;
    rec.dataset_id = dataset_id;
    rec.source_id = source_id;
    rec.section_path = section_path;
    rec.text = text;
    rec.start_byte = start_byte;
    rec.end_byte = end_byte;
    rec.norm_vec = vector ? normalize_vec(vector, dim_) : std::vector<float>(dim_, 0.0f);
    rec.level = sample_level();
    rec.neighbors.resize(static_cast<size_t>(rec.level + 1));

    /* Tokenize for BM25 inverted index */
    auto tokens = tokenize(text);
    rec.token_count = static_cast<uint32_t>(tokens.size());
    dataset_token_totals_[dataset_id] += rec.token_count;

    std::unordered_map<std::string, uint32_t> tf_map;
    for (const auto &tok : tokens) {
        tf_map[tok]++;
    }
    for (const auto &[term, tf] : tf_map) {
        inverted_index_[term].push_back({node_idx, tf});
    }

    nodes_.push_back(std::move(rec));
    ds_map[chunk_id] = node_idx;
    link_hnsw_node(node_idx);
    return true;
}

SearchOutput HybridRetriever::search(
    const std::string &dataset_id,
    const std::string &query_text,
    const float *query_vector,
    size_t dim,
    size_t top_k,
    float min_dense_score,
    float min_sparse_score,
    float rrf_k
) const {
    SearchOutput out;
    out.abstained = true;
    if (dataset_id.empty() || top_k == 0) return out;

    while (pending_writers_.load(std::memory_order_acquire) > 0) {
        std::this_thread::yield();
    }
    std::shared_lock<std::shared_mutex> lock(mutex_);
    auto ds_it = dataset_lookup_.find(dataset_id);
    if (ds_it == dataset_lookup_.end() || ds_it->second.empty()) {
        return out;
    }

    const size_t ds_docs = ds_it->second.size();
    const size_t candidate_pool = std::max<size_t>(top_k * 6, 48);

    std::unordered_map<uint32_t, float> dense_scores;
    std::unordered_map<uint32_t, size_t> dense_ranks;
    std::vector<float> q_norm;
    const bool has_qvec = (query_vector && dim == dim_);

    /* 1. Dense Retrieval (exact tenant scan for <=15k chunks; HNSW for larger corpora) */
    if (has_qvec) {
        q_norm = normalize_vec(query_vector, dim_);
        std::vector<std::pair<float, uint32_t>> dense_ranked;
        if (ds_docs <= 15000) {
            dense_ranked.reserve(ds_docs);
            for (const auto &[cid, idx] : ds_it->second) {
                (void)cid;
                float sim = dot_product(q_norm.data(), nodes_[idx].norm_vec.data(), dim_);
                dense_ranked.push_back({sim, idx});
            }
            std::sort(dense_ranked.begin(), dense_ranked.end(),
                      [](const auto &a, const auto &b) { return a.first > b.first; });
        } else if (entry_point_ >= 0) {
            uint32_t curr = static_cast<uint32_t>(entry_point_);
            float curr_sim = dot_product(q_norm.data(), nodes_[curr].norm_vec.data(), dim_);

            for (int l = max_level_; l > 0; --l) {
                bool improved = true;
                while (improved) {
                    improved = false;
                    if (l < static_cast<int>(nodes_[curr].neighbors.size())) {
                        for (uint32_t nb : nodes_[curr].neighbors[static_cast<size_t>(l)]) {
                            float sim = dot_product(q_norm.data(), nodes_[nb].norm_vec.data(), dim_);
                            if (sim > curr_sim) {
                                curr_sim = sim;
                                curr = nb;
                                improved = true;
                            }
                        }
                    }
                }
            }

            auto layer0 = search_layer(q_norm, curr, std::max(candidate_pool * 2, ef_construction_), 0);
            for (const auto &[sim, idx] : layer0) {
                if (nodes_[idx].dataset_id != dataset_id) continue;
                dense_ranked.push_back({sim, idx});
            }
        }

        size_t rank = 1;
        for (const auto &[sim, idx] : dense_ranked) {
            dense_scores[idx] = sim;
            dense_ranks[idx] = rank++;
            if (rank > candidate_pool) break;
        }
    }

    /* 2. Sparse BM25 Retrieval */
    std::unordered_map<uint32_t, float> sparse_scores;
    std::unordered_map<uint32_t, float> base_sparse_scores;
    std::unordered_map<uint32_t, uint32_t> base_term_hits;
    std::unordered_map<uint32_t, size_t> sparse_ranks;

    auto q_tokens = tokenize(query_text);
    bool is_overview_query = false;
    float max_base_sparse = 0.0f;
    size_t unique_q_count = 0;
    if (!q_tokens.empty()) {
        double avgdl = 1.0;
        auto tot_it = dataset_token_totals_.find(dataset_id);
        if (tot_it != dataset_token_totals_.end() && ds_docs > 0) {
            avgdl = std::max(1.0, static_cast<double>(tot_it->second) / static_cast<double>(ds_docs));
        }

        const double k1 = 1.5;
        const double b = 0.75;
        std::unordered_set<std::string> unique_q(q_tokens.begin(), q_tokens.end());
        unique_q_count = unique_q.size();
        static const std::unordered_set<std::string> intent_triggers = {
            "motive", "motivation", "purpose", "aim", "objective", "objectives", "overview"
        };
        bool has_intent_trigger = false;
        bool has_non_intent_match = false;
        for (const auto &t : unique_q) {
            if (intent_triggers.count(t)) {
                has_intent_trigger = true;
            }
        }

        auto accumulate_term = [&](const std::string &term, float weight, bool is_base) {
            auto inv_it = inverted_index_.find(term);
            if (inv_it == inverted_index_.end()) return;

            size_t df = 0;
            for (const auto &[idx, tf] : inv_it->second) {
                if (nodes_[idx].dataset_id == dataset_id) df++;
            }
            if (df == 0) return;
            if (is_base && !intent_triggers.count(term)) {
                has_non_intent_match = true;
            }

            double idf = std::log((static_cast<double>(ds_docs) - static_cast<double>(df) + 0.5) /
                                  (static_cast<double>(df) + 0.5) + 1.0);

            for (const auto &[idx, tf] : inv_it->second) {
                if (nodes_[idx].dataset_id != dataset_id) continue;
                double dl = static_cast<double>(nodes_[idx].token_count);
                double num = static_cast<double>(tf) * (k1 + 1.0);
                double den = static_cast<double>(tf) + k1 * (1.0 - b + b * (dl / avgdl));
                float contrib = weight * static_cast<float>(idf * (num / den));
                sparse_scores[idx] += contrib;
                if (is_base) {
                    base_sparse_scores[idx] += contrib;
                    base_term_hits[idx] += 1;
                }
            }
        };

        for (const auto &term : unique_q) {
            accumulate_term(term, 1.0f, true);
        }
        for (const auto &[idx, sc] : base_sparse_scores) {
            (void)idx;
            if (sc > max_base_sparse) max_base_sparse = sc;
        }

        is_overview_query = has_intent_trigger && has_non_intent_match;
        if (is_overview_query) {
            for (const char *exp : {"objective", "objectives", "introduction", "overview",
                                    "abstract", "purpose", "motivation"}) {
                if (!unique_q.count(exp)) {
                    accumulate_term(exp, 0.35f, false);
                }
            }
        }

        std::vector<std::pair<float, uint32_t>> bm25_ranked;
        bm25_ranked.reserve(sparse_scores.size());
        for (const auto &[idx, sc] : sparse_scores) {
            bm25_ranked.push_back({sc, idx});
        }
        std::sort(bm25_ranked.begin(), bm25_ranked.end(),
                  [](const auto &a, const auto &b) { return a.first > b.first; });

        size_t rank = 1;
        for (const auto &[sc, idx] : bm25_ranked) {
            (void)sc;
            sparse_ranks[idx] = rank++;
            if (rank > candidate_pool) break;
        }
    }

    /* 3. Reciprocal Rank Fusion (RRF) */
    std::unordered_set<uint32_t> union_ids;
    for (const auto &[idx, _] : dense_ranks) union_ids.insert(idx);
    for (const auto &[idx, _] : sparse_ranks) union_ids.insert(idx);
    if (is_overview_query && !sparse_ranks.empty()) {
        for (const auto &[cid, idx] : ds_it->second) {
            (void)cid;
            const auto &sec = nodes_[idx].section_path;
            if ((sec == "Page 1" || sec == "Page 2") && nodes_[idx].start_byte < 3000) {
                union_ids.insert(idx);
            }
        }
    }

    if (union_ids.empty()) return out;

    /* Re-rank dense scores across all union candidates so BM25 rescues also get true dense rank */
    if (has_qvec) {
        std::vector<std::pair<float, uint32_t>> union_dense;
        union_dense.reserve(union_ids.size());
        for (uint32_t idx : union_ids) {
            float sim = dense_scores.count(idx)
                            ? dense_scores[idx]
                            : dot_product(q_norm.data(), nodes_[idx].norm_vec.data(), dim_);
            dense_scores[idx] = sim;
            union_dense.push_back({sim, idx});
        }
        std::sort(union_dense.begin(), union_dense.end(),
                  [](const auto &a, const auto &b) { return a.first > b.first; });
        dense_ranks.clear();
        for (size_t i = 0; i < union_dense.size(); ++i) {
            dense_ranks[union_dense[i].second] = i + 1;
        }
    }

    const float k_val = rrf_k > 0.0f ? rrf_k : 60.0f;
    const float dense_floor = std::min(min_dense_score * 0.5f, 0.25f);
    std::vector<SearchHit> merged;
    merged.reserve(union_ids.size());

    for (uint32_t idx : union_ids) {
        const ChunkRecord &rec = nodes_[idx];
        float d_sc = dense_scores.count(idx) ? dense_scores[idx] : 0.0f;
        float s_sc = sparse_scores.count(idx) ? sparse_scores[idx] : 0.0f;

        float fused = 0.0f;
        if (dense_ranks.count(idx)) {
            float d_w = (d_sc >= dense_floor) ? 0.65f : 0.15f;
            fused += d_w / (k_val + static_cast<float>(dense_ranks[idx]));
        }
        if (sparse_ranks.count(idx)) {
            fused += 0.35f / (k_val + static_cast<float>(sparse_ranks[idx]));
        }
        if (is_overview_query && (rec.section_path == "Page 1" || rec.section_path == "Page 2") &&
            rec.start_byte < 3000) {
            fused += 0.25f / (k_val + 1.0f);
        }

        SearchHit hit;
        hit.chunk_id = rec.chunk_id;
        hit.dense_score = d_sc;
        hit.sparse_score = s_sc;
        hit.fused_score = fused;
        hit.start_byte = rec.start_byte;
        hit.end_byte = rec.end_byte;
        hit.dataset_id = rec.dataset_id;
        hit.source_id = rec.source_id;
        hit.section_path = rec.section_path;
        hit.text = rec.text;
        merged.push_back(std::move(hit));
    }

    std::sort(merged.begin(), merged.end(), [](const SearchHit &a, const SearchHit &b) {
        return a.fused_score > b.fused_score;
    });

    if (merged.size() > top_k) {
        merged.resize(top_k);
    }

    /* 4. Strict Pre-Generation Abstention Gate */
    const SearchHit &best = merged[0];
    bool passes_dense = has_qvec && (best.dense_score >= min_dense_score);
    float best_base_sparse = 0.0f;
    uint32_t best_base_hits = 0;
    auto bs_it = ds_it->second.find(best.chunk_id);
    if (bs_it != ds_it->second.end()) {
        if (base_sparse_scores.count(bs_it->second)) {
            best_base_sparse = base_sparse_scores[bs_it->second];
        }
        if (base_term_hits.count(bs_it->second)) {
            best_base_hits = base_term_hits[bs_it->second];
        }
    }
    float effective_sparse = is_overview_query ? max_base_sparse : best_base_sparse;
    uint32_t min_term_hits = (!is_overview_query && unique_q_count >= 4) ? 2u : 1u;
    bool passes_sparse = (!q_tokens.empty()) &&
                         (effective_sparse >= min_sparse_score) &&
                         (is_overview_query || best_base_hits >= min_term_hits);
    out.abstained = !(passes_dense || passes_sparse);
    out.hits = std::move(merged);
    return out;
}

size_t HybridRetriever::count(const std::string &dataset_id) const {
    while (pending_writers_.load(std::memory_order_acquire) > 0) {
        std::this_thread::yield();
    }
    std::shared_lock<std::shared_mutex> lock(mutex_);
    auto it = dataset_lookup_.find(dataset_id);
    return it == dataset_lookup_.end() ? 0 : it->second.size();
}

size_t HybridRetriever::total_count() const {
    while (pending_writers_.load(std::memory_order_acquire) > 0) {
        std::this_thread::yield();
    }
    std::shared_lock<std::shared_mutex> lock(mutex_);
    return nodes_.size();
}

bool HybridRetriever::save(const std::string &filepath) const {
    std::lock_guard<std::mutex> save_lock(save_mutex_);
    while (pending_writers_.load(std::memory_order_acquire) > 0) {
        std::this_thread::yield();
    }
    std::shared_lock<std::shared_mutex> lock(mutex_);
    std::string tmp_path = filepath + ".tmp";
    {
        std::ofstream os(tmp_path, std::ios::binary | std::ios::trunc);
        if (!os) return false;

        const uint32_t magic = 0xAE615003u;
        os.write(reinterpret_cast<const char *>(&magic), sizeof(magic));
        uint64_t dim64 = dim_;
        uint64_t m64 = hnsw_m_;
        uint64_t ef64 = ef_construction_;
        uint64_t count64 = nodes_.size();
        os.write(reinterpret_cast<const char *>(&dim64), sizeof(dim64));
        os.write(reinterpret_cast<const char *>(&m64), sizeof(m64));
        os.write(reinterpret_cast<const char *>(&ef64), sizeof(ef64));
        os.write(reinterpret_cast<const char *>(&count64), sizeof(count64));
        int32_t ep32 = entry_point_;
        int32_t max_lvl32 = static_cast<int32_t>(max_level_);
        os.write(reinterpret_cast<const char *>(&ep32), sizeof(ep32));
        os.write(reinterpret_cast<const char *>(&max_lvl32), sizeof(max_lvl32));

        for (const auto &rec : nodes_) {
            os.write(reinterpret_cast<const char *>(&rec.chunk_id), sizeof(rec.chunk_id));
            uint64_t sb = rec.start_byte;
            uint64_t eb = rec.end_byte;
            os.write(reinterpret_cast<const char *>(&sb), sizeof(sb));
            os.write(reinterpret_cast<const char *>(&eb), sizeof(eb));
            write_str(os, rec.dataset_id);
            write_str(os, rec.source_id);
            write_str(os, rec.section_path);
            write_str(os, rec.text);
            os.write(reinterpret_cast<const char *>(rec.norm_vec.data()),
                     static_cast<std::streamsize>(dim_ * sizeof(float)));
            int32_t rec_lvl32 = static_cast<int32_t>(rec.level);
            uint32_t num_layers = static_cast<uint32_t>(rec.neighbors.size());
            os.write(reinterpret_cast<const char *>(&rec_lvl32), sizeof(rec_lvl32));
            os.write(reinterpret_cast<const char *>(&num_layers), sizeof(num_layers));
            for (const auto &layer_nbs : rec.neighbors) {
                uint32_t nb_count = static_cast<uint32_t>(layer_nbs.size());
                os.write(reinterpret_cast<const char *>(&nb_count), sizeof(nb_count));
                if (nb_count > 0) {
                    os.write(reinterpret_cast<const char *>(layer_nbs.data()),
                             static_cast<std::streamsize>(nb_count * sizeof(uint32_t)));
                }
            }
        }
        os.flush();
        if (!os.good()) return false;
    }
    std::error_code ec;
    std::filesystem::rename(tmp_path, filepath, ec);
    if (ec) {
        std::filesystem::copy_file(tmp_path, filepath,
                                   std::filesystem::copy_options::overwrite_existing, ec);
        std::filesystem::remove(tmp_path);
        return !ec;
    }
    return true;
}

HybridRetriever *HybridRetriever::load(const std::string &filepath) {
    std::ifstream is(filepath, std::ios::binary);
    if (!is) return nullptr;

    uint32_t magic = 0;
    if (!is.read(reinterpret_cast<char *>(&magic), sizeof(magic)) ||
        (magic != 0xAE615001u && magic != 0xAE615002u && magic != 0xAE615003u)) {
        return nullptr;
    }
    uint64_t dim64 = 0, m64 = 0, ef64 = 0, count64 = 0;
    if (!is.read(reinterpret_cast<char *>(&dim64), sizeof(dim64)) ||
        !is.read(reinterpret_cast<char *>(&m64), sizeof(m64)) ||
        !is.read(reinterpret_cast<char *>(&ef64), sizeof(ef64)) ||
        !is.read(reinterpret_cast<char *>(&count64), sizeof(count64)) ||
        dim64 == 0) {
        return nullptr;
    }

    if (magic == 0xAE615003u) {
        int32_t ep32 = -1;
        int32_t max_lvl32 = -1;
        if (!is.read(reinterpret_cast<char *>(&ep32), sizeof(ep32)) ||
            !is.read(reinterpret_cast<char *>(&max_lvl32), sizeof(max_lvl32))) {
            return nullptr;
        }
        if (count64 > static_cast<uint64_t>(UINT32_MAX)) {
            return nullptr;
        }
        if (ep32 != -1 && (ep32 < 0 || static_cast<uint64_t>(ep32) >= count64)) {
            return nullptr;
        }

        auto *ret = new HybridRetriever(static_cast<size_t>(dim64),
                                        static_cast<size_t>(m64),
                                        static_cast<size_t>(ef64));
        ret->entry_point_ = ep32;
        ret->max_level_ = static_cast<int>(max_lvl32);
        ret->nodes_.reserve(static_cast<size_t>(count64));

        for (uint64_t i = 0; i < count64; ++i) {
            uint64_t cid = 0, sb = 0, eb = 0;
            std::string ds, src, sec, txt;
            std::vector<float> vec(static_cast<size_t>(dim64));
            if (!is.read(reinterpret_cast<char *>(&cid), sizeof(cid)) ||
                !is.read(reinterpret_cast<char *>(&sb), sizeof(sb)) ||
                !is.read(reinterpret_cast<char *>(&eb), sizeof(eb)) ||
                !read_str(is, ds) || !read_str(is, src) || !read_str(is, sec) || !read_str(is, txt) ||
                !is.read(reinterpret_cast<char *>(vec.data()),
                         static_cast<std::streamsize>(dim64 * sizeof(float)))) {
                delete ret;
                return nullptr;
            }
            int32_t rec_lvl32 = 0;
            uint32_t num_layers = 0;
            if (!is.read(reinterpret_cast<char *>(&rec_lvl32), sizeof(rec_lvl32)) ||
                !is.read(reinterpret_cast<char *>(&num_layers), sizeof(num_layers)) ||
                rec_lvl32 < 0 || num_layers == 0 || num_layers > 64 ||
                num_layers != static_cast<uint32_t>(rec_lvl32 + 1)) {
                delete ret;
                return nullptr;
            }

            ChunkRecord rec;
            rec.chunk_id = cid;
            rec.dataset_id = std::move(ds);
            rec.source_id = std::move(src);
            rec.section_path = std::move(sec);
            rec.text = std::move(txt);
            rec.start_byte = static_cast<size_t>(sb);
            rec.end_byte = static_cast<size_t>(eb);
            rec.norm_vec = std::move(vec);
            rec.level = static_cast<int>(rec_lvl32);
            rec.neighbors.resize(num_layers);

            for (uint32_t l = 0; l < num_layers; ++l) {
                uint32_t nb_count = 0;
                if (!is.read(reinterpret_cast<char *>(&nb_count), sizeof(nb_count)) ||
                    nb_count > 4096 || static_cast<uint64_t>(nb_count) > count64) {
                    delete ret;
                    return nullptr;
                }
                if (nb_count > 0) {
                    rec.neighbors[l].resize(nb_count);
                    if (!is.read(reinterpret_cast<char *>(rec.neighbors[l].data()),
                                 static_cast<std::streamsize>(nb_count * sizeof(uint32_t)))) {
                        delete ret;
                        return nullptr;
                    }
                    for (uint32_t nb : rec.neighbors[l]) {
                        if (static_cast<uint64_t>(nb) >= count64) {
                            delete ret;
                            return nullptr;
                        }
                    }
                }
            }

            uint32_t node_idx = static_cast<uint32_t>(ret->nodes_.size());
            auto tokens = tokenize(rec.text);
            rec.token_count = static_cast<uint32_t>(tokens.size());
            ret->dataset_token_totals_[rec.dataset_id] += rec.token_count;

            std::unordered_map<std::string, uint32_t> tf_map;
            for (const auto &tok : tokens) {
                tf_map[tok]++;
            }
            for (const auto &[term, tf] : tf_map) {
                ret->inverted_index_[term].push_back({node_idx, tf});
            }

            ret->dataset_lookup_[rec.dataset_id][rec.chunk_id] = node_idx;
            ret->nodes_.push_back(std::move(rec));
        }
        return ret;
    }

    auto *ret = new HybridRetriever(static_cast<size_t>(dim64),
                                    static_cast<size_t>(m64),
                                    static_cast<size_t>(ef64));
    std::vector<float> vec(static_cast<size_t>(dim64));

    for (uint64_t i = 0; i < count64; ++i) {
        uint64_t cid = 0, sb = 0, eb = 0;
        std::string ds, src, sec, txt;
        if (!is.read(reinterpret_cast<char *>(&cid), sizeof(cid)) ||
            !is.read(reinterpret_cast<char *>(&sb), sizeof(sb)) ||
            !is.read(reinterpret_cast<char *>(&eb), sizeof(eb)) ||
            !read_str(is, ds) || !read_str(is, src) || !read_str(is, sec) || !read_str(is, txt) ||
            !is.read(reinterpret_cast<char *>(vec.data()),
                     static_cast<std::streamsize>(dim64 * sizeof(float)))) {
            delete ret;
            return nullptr;
        }
        ret->upsert(ds, cid, src, sec, txt, static_cast<size_t>(sb), static_cast<size_t>(eb),
                    vec.data(), static_cast<size_t>(dim64));
    }
    return ret;
}

} /* namespace aegis */

/* =================== C FFI IMPLEMENTATION =================== */

struct AegisRetrieverHandle {
    aegis::HybridRetriever *impl;
};

extern "C" {

AegisRetrieverHandle *aegis_retriever_create(size_t dim, size_t hnsw_m, size_t ef_construction) {
    if (dim == 0) return nullptr;
    auto *h = new AegisRetrieverHandle();
    h->impl = new aegis::HybridRetriever(dim, hnsw_m, ef_construction);
    return h;
}

void aegis_retriever_destroy(AegisRetrieverHandle *handle) {
    if (!handle) return;
    delete handle->impl;
    delete handle;
}

int aegis_retriever_upsert(
    AegisRetrieverHandle *handle,
    const char *dataset_id,
    uint64_t chunk_id,
    const char *source_id,
    const char *section_path,
    const char *text,
    size_t start_byte,
    size_t end_byte,
    const float *vector,
    size_t dim
) {
    if (!handle || !handle->impl || !dataset_id || !source_id || !text) return -1;
    bool ok = handle->impl->upsert(
        dataset_id,
        chunk_id,
        source_id,
        section_path ? section_path : "",
        text,
        start_byte,
        end_byte,
        vector,
        dim
    );
    return ok ? 0 : -2;
}

int aegis_retriever_search(
    AegisRetrieverHandle *handle,
    const char *dataset_id,
    const char *query_text,
    const float *query_vector,
    size_t dim,
    size_t top_k,
    float min_dense_score,
    float min_sparse_score,
    float rrf_k,
    AegisSearchResult *out_result
) {
    if (!handle || !handle->impl || !dataset_id || !out_result) return -1;
    std::memset(out_result, 0, sizeof(*out_result));

    auto res = handle->impl->search(
        dataset_id,
        query_text ? query_text : "",
        query_vector,
        dim,
        top_k,
        min_dense_score,
        min_sparse_score,
        rrf_k
    );

    out_result->abstained = res.abstained ? 1 : 0;
    out_result->count = res.hits.size();
    if (res.hits.empty()) return 0;

    out_result->hits = static_cast<AegisSearchHit *>(
        std::calloc(res.hits.size(), sizeof(AegisSearchHit))
    );
    if (!out_result->hits) {
        out_result->count = 0;
        return -2;
    }

    for (size_t i = 0; i < res.hits.size(); ++i) {
        const auto &src = res.hits[i];
        auto &dst = out_result->hits[i];
        dst.chunk_id = src.chunk_id;
        dst.dense_score = src.dense_score;
        dst.sparse_score = src.sparse_score;
        dst.fused_score = src.fused_score;
        dst.start_byte = src.start_byte;
        dst.end_byte = src.end_byte;
        dst.dataset_id = aegis::c_strdup(src.dataset_id);
        dst.source_id = aegis::c_strdup(src.source_id);
        dst.section_path = aegis::c_strdup(src.section_path);
        dst.text = aegis::c_strdup(src.text);
    }
    return 0;
}

void aegis_retriever_result_free(AegisSearchResult *result) {
    if (!result) return;
    for (size_t i = 0; i < result->count; ++i) {
        std::free(result->hits[i].dataset_id);
        std::free(result->hits[i].source_id);
        std::free(result->hits[i].section_path);
        std::free(result->hits[i].text);
    }
    std::free(result->hits);
    result->hits = nullptr;
    result->count = 0;
    result->abstained = 1;
}

size_t aegis_retriever_count(const AegisRetrieverHandle *handle, const char *dataset_id) {
    if (!handle || !handle->impl) return 0;
    return dataset_id ? handle->impl->count(dataset_id) : handle->impl->total_count();
}

int aegis_retriever_save(const AegisRetrieverHandle *handle, const char *filepath) {
    if (!handle || !handle->impl || !filepath) return -1;
    return handle->impl->save(filepath) ? 0 : -2;
}

AegisRetrieverHandle *aegis_retriever_load(const char *filepath) {
    if (!filepath) return nullptr;
    auto *impl = aegis::HybridRetriever::load(filepath);
    if (!impl) return nullptr;
    auto *h = new AegisRetrieverHandle();
    h->impl = impl;
    return h;
}

} /* extern "C" */
