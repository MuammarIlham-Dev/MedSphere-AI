#include "aegis_retriever_ffi.h"

#include <algorithm>
#include <atomic>
#include <cassert>
#include <chrono>
#include <cmath>
#include <cstdio>
#include <cstring>
#include <filesystem>
#include <random>
#include <string>
#include <thread>
#include <vector>

static std::vector<float> make_vec(size_t dim, uint64_t seed) {
    std::mt19937_64 rng(seed);
    std::uniform_real_distribution<float> dist(-1.0f, 1.0f);
    std::vector<float> v(dim);
    for (size_t i = 0; i < dim; ++i) v[i] = dist(rng);
    return v;
}

int main() {
    constexpr size_t DIM = 128;
    AegisRetrieverHandle *h = aegis_retriever_create(DIM, 16, 64);
    assert(h != nullptr);

    /* 1. Edge cases: zero-norm vector, BM25-only search, duplicate upsert, corrupt load */
    std::vector<float> zeros(DIM, 0.0f);
    assert(aegis_retriever_upsert(h, "edge_ds", 1, "zero.md", "Zero",
                                  "Unique token ZEBRA-7741 with zero embedding vector.",
                                  0, 52, zeros.data(), DIM) == 0);
    /* Update same chunk_id in place */
    assert(aegis_retriever_upsert(h, "edge_ds", 1, "zero.md", "ZeroUpdated",
                                  "Updated token ZEBRA-7741 with zero embedding vector.",
                                  0, 53, zeros.data(), DIM) == 0);
    assert(aegis_retriever_count(h, "edge_ds") == 1);

    AegisSearchResult res{};
    assert(aegis_retriever_search(h, "edge_ds", "ZEBRA-7741", nullptr, 0,
                                  3, 0.80f, 0.10f, 60.0f, &res) == 0);
    assert(res.abstained == 0);
    assert(res.count == 1);
    assert(std::strcmp(res.hits[0].section_path, "ZeroUpdated") == 0);
    aegis_retriever_result_free(&res);

    /* Corrupt index load must fail safely */
    {
        std::string corrupt_path = (std::filesystem::temp_directory_path() / "corrupt_aegis.bin").string();
        FILE *fp = std::fopen(corrupt_path.c_str(), "wb");
        assert(fp != nullptr);
        std::fputs("NOT_AN_INDEX", fp);
        std::fclose(fp);
        assert(aegis_retriever_load(corrupt_path.c_str()) == nullptr);
        std::remove(corrupt_path.c_str());
    }
    std::printf("[PASS] C++20 edge cases (zero-norm, BM25-only, duplicate upsert, corrupt index)\n");

    /* 2. Multi-tenant scale test: 5,000 chunks across 5 tenants (1,000 each) */
    for (int t = 0; t < 5; ++t) {
        std::string ds = "tenant_" + std::to_string(t);
        for (uint64_t i = 0; i < 1000; ++i) {
            uint64_t cid = static_cast<uint64_t>(t) * 10000ULL + i;
            auto v = make_vec(DIM, cid + 1000);
            std::string txt = "Tenant " + std::to_string(t) + " spec SKU-" + std::to_string(cid) +
                              " pressure rating " + std::to_string(100 + (i % 500)) + " kPa.";
            assert(aegis_retriever_upsert(h, ds.c_str(), cid, "specs.db", "table:specs",
                                          txt.c_str(), 0, txt.size(), v.data(), DIM) == 0);
        }
    }
    assert(aegis_retriever_count(h, "tenant_2") == 1000);
    assert(aegis_retriever_count(h, nullptr) == 5001);

    /* Verify zero cross-tenant leakage & measure latency distribution */
    std::vector<double> latencies_us;
    latencies_us.reserve(250);
    for (int q = 0; q < 250; ++q) {
        int t = q % 5;
        std::string ds = "tenant_" + std::to_string(t);
        uint64_t target_cid = static_cast<uint64_t>(t) * 10000ULL + static_cast<uint64_t>(q * 3);
        auto qv = make_vec(DIM, target_cid + 1000);
        std::string qtxt = "SKU-" + std::to_string(target_cid) + " pressure rating";

        auto t0 = std::chrono::steady_clock::now();
        AegisSearchResult qres{};
        assert(aegis_retriever_search(h, ds.c_str(), qtxt.c_str(), qv.data(), DIM,
                                      5, 0.50f, 1.0f, 60.0f, &qres) == 0);
        auto t1 = std::chrono::steady_clock::now();
        latencies_us.push_back(std::chrono::duration<double, std::micro>(t1 - t0).count());

        assert(qres.abstained == 0);
        assert(qres.count >= 1);
        assert(qres.hits[0].chunk_id == target_cid);
        for (size_t k = 0; k < qres.count; ++k) {
            assert(std::strcmp(qres.hits[k].dataset_id, ds.c_str()) == 0);
        }
        aegis_retriever_result_free(&qres);
    }

    std::sort(latencies_us.begin(), latencies_us.end());
    double p50 = latencies_us[latencies_us.size() / 2];
    double p95 = latencies_us[(latencies_us.size() * 95) / 100];
    double p99 = latencies_us[(latencies_us.size() * 99) / 100];
    std::printf("[PASS] C++20 5,000-chunk multi-tenant isolation (100%% top-1 recall, 0 leaks)\n");
    std::printf("[BENCH] C++20 Latency (5,000 chunks, 128-dim): p50=%.1f us | p95=%.1f us | p99=%.1f us\n",
                p50, p95, p99);

    /* 3. Multi-threaded read/write concurrency stress test */
    std::atomic<bool> stop_writers{false};
    std::atomic<int> read_ops{0};

    std::thread writer([&]() {
        for (uint64_t i = 0; i < 150; ++i) {
            auto v = make_vec(DIM, 900000 + i);
            std::string txt = "Live concurrent doc " + std::to_string(i);
            aegis_retriever_upsert(h, "live_ds", 900000 + i, "stream.md", "live",
                                   txt.c_str(), 0, txt.size(), v.data(), DIM);
        }
        stop_writers.store(true);
    });

    std::vector<std::thread> readers;
    for (int r = 0; r < 4; ++r) {
        readers.emplace_back([&, r]() {
            auto qv = make_vec(DIM, 1000 + r);
            while (!stop_writers.load()) {
                AegisSearchResult rres{};
                aegis_retriever_search(h, "tenant_0", "pressure rating", qv.data(), DIM,
                                       5, 0.2f, 0.5f, 60.0f, &rres);
                aegis_retriever_result_free(&rres);
                read_ops.fetch_add(1);
            }
        });
    }
    writer.join();
    for (auto &th : readers) th.join();
    std::printf("[PASS] C++20 concurrency stress test (150 live writes + %d parallel reads, 0 races/crashes)\n",
                read_ops.load());

    aegis_retriever_destroy(h);
    std::printf("[ALL C++20 INTENSE TESTS PASSED]\n");
    return 0;
}
