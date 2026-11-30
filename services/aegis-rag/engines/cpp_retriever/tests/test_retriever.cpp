#include "aegis_retriever_ffi.h"

#include <cassert>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <random>
#include <string>
#include <vector>

static std::vector<float> make_vec(size_t dim, uint64_t seed) {
    std::mt19937_64 rng(seed);
    std::uniform_real_distribution<float> dist(-1.0f, 1.0f);
    std::vector<float> v(dim);
    for (size_t i = 0; i < dim; ++i) v[i] = dist(rng);
    return v;
}

int main() {
    constexpr size_t DIM = 64;
    AegisRetrieverHandle *h = aegis_retriever_create(DIM, 16, 64);
    assert(h != nullptr);

    auto v_billing = make_vec(DIM, 101);
    auto v_refund = make_vec(DIM, 202);
    auto v_sku = make_vec(DIM, 303);

    assert(aegis_retriever_upsert(h, "prod_docs", 1, "policy.md", "Billing",
                                  "Enterprise plan costs $499 per month with 99.95% SLA.",
                                  0, 54, v_billing.data(), DIM) == 0);
    assert(aegis_retriever_upsert(h, "prod_docs", 2, "policy.md", "Refunds",
                                  "Refunds are processed within 14 calendar days.",
                                  55, 101, v_refund.data(), DIM) == 0);
    assert(aegis_retriever_upsert(h, "prod_docs", 3, "catalog.jsonl", "records",
                                  "SKU AX-9021 titanium valve pressure rating 450 PSI.",
                                  0, 51, v_sku.data(), DIM) == 0);
    /* Isolated tenant dataset */
    assert(aegis_retriever_upsert(h, "other_tenant", 99, "secret.md", "Private",
                                  "Enterprise plan costs $99999 secret internal price.",
                                  0, 51, v_billing.data(), DIM) == 0);

    /* 1. Verify hybrid retrieval + tenant isolation */
    AegisSearchResult res{};
    assert(aegis_retriever_search(h, "prod_docs", "Enterprise plan SLA cost",
                                  v_billing.data(), DIM, 3, 0.70f, 1.0f, 60.0f, &res) == 0);
    assert(res.abstained == 0);
    assert(res.count >= 1);
    assert(res.hits[0].chunk_id == 1);
    assert(std::strcmp(res.hits[0].dataset_id, "prod_docs") == 0);
    assert(res.hits[0].dense_score > 0.99f);
    aegis_retriever_result_free(&res);
    std::printf("[PASS] test_hybrid_and_tenant_isolation\n");

    /* 2. Verify exact-code BM25 rescue even with unrelated vector */
    auto v_noise = make_vec(DIM, 9999);
    assert(aegis_retriever_search(h, "prod_docs", "AX-9021 pressure rating",
                                  v_noise.data(), DIM, 3, 0.85f, 0.5f, 60.0f, &res) == 0);
    assert(res.abstained == 0);
    assert(res.hits[0].chunk_id == 3);
    aegis_retriever_result_free(&res);
    std::printf("[PASS] test_bm25_exact_identifier_rescue\n");

    /* 3. Verify strict pre-generation abstention on out-of-context query */
    assert(aegis_retriever_search(h, "prod_docs", "Who won the 1998 World Cup?",
                                  v_noise.data(), DIM, 3, 0.80f, 1.5f, 60.0f, &res) == 0);
    assert(res.abstained == 1);
    aegis_retriever_result_free(&res);
    std::printf("[PASS] test_strict_abstention_gate\n");

    /* 3b. Verify single-homonym bypass does not defeat abstention on multi-term queries */
    assert(aegis_retriever_upsert(h, "med_docs", 201, "harrisons.pdf", "Page 236",
                                  "Extension of orbital pseudotumor through the superior orbital fissure.",
                                  0, 69, v_billing.data(), DIM) == 0);
    assert(aegis_retriever_search(h, "med_docs",
                                  "What is the orbital velocity of SpaceX Starship around Jupiter in 2029?",
                                  v_noise.data(), DIM, 3, 0.42f, 0.8f, 60.0f, &res) == 0);
    assert(res.abstained == 1);
    aegis_retriever_result_free(&res);
    std::printf("[PASS] test_single_homonym_abstention_gate\n");

    /* 4. Persistence v3 (serialized HNSW graph edges) save + load + search round-trip */
    std::string idx_path = (std::filesystem::temp_directory_path() / "aegis_test_index.bin").string();
    assert(aegis_retriever_save(h, idx_path.c_str()) == 0);
    {
        FILE *fp = std::fopen(idx_path.c_str(), "rb");
        assert(fp != nullptr);
        uint32_t magic = 0;
        assert(std::fread(&magic, sizeof(magic), 1, fp) == 1);
        std::fclose(fp);
        assert(magic == 0xAE615003u);
    }
    AegisRetrieverHandle *h2 = aegis_retriever_load(idx_path.c_str());
    assert(h2 != nullptr);
    assert(aegis_retriever_count(h2, "prod_docs") == 3);
    assert(aegis_retriever_search(h2, "prod_docs", "Enterprise plan SLA cost",
                                  v_billing.data(), DIM, 3, 0.70f, 1.0f, 60.0f, &res) == 0);
    assert(res.abstained == 0);
    assert(res.count >= 1);
    assert(res.hits[0].chunk_id == 1);
    aegis_retriever_result_free(&res);
    aegis_retriever_destroy(h2);
    std::remove(idx_path.c_str());
    std::printf("[PASS] test_binary_persistence\n");

    /* 5. Latency benchmark over 1,000 chunks */
    for (uint64_t i = 100; i < 1100; ++i) {
        auto v = make_vec(DIM, i + 5000);
        aegis_retriever_upsert(h, "bench_ds", i, "corpus.md", "bench",
                               "Standard engineering documentation chunk for vector search benchmarking.",
                               0, 72, v.data(), DIM);
    }
    auto qv = make_vec(DIM, 5555);
    auto t0 = std::chrono::steady_clock::now();
    constexpr int ITERS = 200;
    for (int i = 0; i < ITERS; ++i) {
        AegisSearchResult bres{};
        aegis_retriever_search(h, "bench_ds", "vector search benchmarking",
                               qv.data(), DIM, 5, 0.2f, 0.5f, 60.0f, &bres);
        aegis_retriever_result_free(&bres);
    }
    auto t1 = std::chrono::steady_clock::now();
    double us_per_q = std::chrono::duration<double, std::micro>(t1 - t0).count() / ITERS;
    std::printf("[BENCH] C++20 Hybrid HNSW+BM25 (1,000 chunks, 64-dim): %.1f us/query\n", us_per_q);

    aegis_retriever_destroy(h);
    return 0;
}
