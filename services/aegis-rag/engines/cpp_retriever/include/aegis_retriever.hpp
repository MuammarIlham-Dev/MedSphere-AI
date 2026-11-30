#ifndef AEGIS_RETRIEVER_HPP
#define AEGIS_RETRIEVER_HPP

#include <cstddef>
#include <cstdint>
#include <random>
#include <atomic>
#include <mutex>
#include <shared_mutex>
#include <thread>
#include <string>
#include <unordered_map>
#include <vector>

namespace aegis {

struct ChunkRecord {
    uint64_t chunk_id = 0;
    std::string dataset_id;
    std::string source_id;
    std::string section_path;
    std::string text;
    size_t start_byte = 0;
    size_t end_byte = 0;
    std::vector<float> norm_vec;
    uint32_t token_count = 0;
    int level = 0;
    std::vector<std::vector<uint32_t>> neighbors; /* neighbors[layer] = internal node ids */
};

struct SearchHit {
    uint64_t chunk_id = 0;
    float dense_score = 0.0f;
    float sparse_score = 0.0f;
    float fused_score = 0.0f;
    size_t start_byte = 0;
    size_t end_byte = 0;
    std::string dataset_id;
    std::string source_id;
    std::string section_path;
    std::string text;
};

struct SearchOutput {
    std::vector<SearchHit> hits;
    bool abstained = true;
};

class HybridRetriever {
public:
    HybridRetriever(size_t dim, size_t hnsw_m = 16, size_t ef_construction = 128);

    bool upsert(
        const std::string &dataset_id,
        uint64_t chunk_id,
        const std::string &source_id,
        const std::string &section_path,
        const std::string &text,
        size_t start_byte,
        size_t end_byte,
        const float *vector,
        size_t dim
    );

    SearchOutput search(
        const std::string &dataset_id,
        const std::string &query_text,
        const float *query_vector,
        size_t dim,
        size_t top_k,
        float min_dense_score,
        float min_sparse_score,
        float rrf_k = 60.0f
    ) const;

    size_t count(const std::string &dataset_id) const;
    size_t total_count() const;

    bool save(const std::string &filepath) const;
    static HybridRetriever *load(const std::string &filepath);

private:
    size_t dim_;
    size_t hnsw_m_;
    size_t ef_construction_;
    int max_level_ = -1;
    int32_t entry_point_ = -1;

    mutable std::shared_mutex mutex_;
    mutable std::mutex save_mutex_;
    mutable std::atomic<uint32_t> pending_writers_{0};
    std::mt19937_64 rng_;

    std::vector<ChunkRecord> nodes_;
    /* dataset_id -> (chunk_id -> internal node index) */
    std::unordered_map<std::string, std::unordered_map<uint64_t, uint32_t>> dataset_lookup_;
    /* BM25 inverted index: term -> list of (node_idx, tf) */
    std::unordered_map<std::string, std::vector<std::pair<uint32_t, uint32_t>>> inverted_index_;
    /* Per-dataset total tokens for accurate BM25 avgdl */
    std::unordered_map<std::string, uint64_t> dataset_token_totals_;

    static float dot_product(const float *a, const float *b, size_t n);
    static std::vector<float> normalize_vec(const float *v, size_t n);
    static std::vector<std::string> tokenize(const std::string &text);

    int sample_level();
    std::vector<std::pair<float, uint32_t>> search_layer(
        const std::vector<float> &q,
        uint32_t ep,
        size_t ef,
        int layer
    ) const;
    void link_hnsw_node(uint32_t node_idx);
};

} /* namespace aegis */

#endif /* AEGIS_RETRIEVER_HPP */
