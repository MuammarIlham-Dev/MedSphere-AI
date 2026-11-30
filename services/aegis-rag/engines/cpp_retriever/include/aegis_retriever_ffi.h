#ifndef AEGIS_RETRIEVER_FFI_H
#define AEGIS_RETRIEVER_FFI_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef struct AegisRetrieverHandle AegisRetrieverHandle;

typedef struct {
    uint64_t chunk_id;
    float dense_score;
    float sparse_score;
    float fused_score;
    size_t start_byte;
    size_t end_byte;
    char *dataset_id;
    char *source_id;
    char *section_path;
    char *text;
} AegisSearchHit;

typedef struct {
    AegisSearchHit *hits;
    size_t count;
    int abstained; /* 1 if top result failed minimum relevance floor, 0 otherwise */
} AegisSearchResult;

AegisRetrieverHandle *aegis_retriever_create(
    size_t dim,
    size_t hnsw_m,
    size_t ef_construction
);

void aegis_retriever_destroy(AegisRetrieverHandle *handle);

/* Upsert a chunk with its normalized or unnormalized dense embedding vector.
 * Returns 0 on success, negative on error. */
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
);

/* Hybrid HNSW + BM25 + RRF search scoped strictly to dataset_id.
 * query_vector may be NULL if running BM25-only mode. */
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
);

void aegis_retriever_result_free(AegisSearchResult *result);

/* Returns chunk count for dataset_id (or total across all datasets if dataset_id is NULL). */
size_t aegis_retriever_count(const AegisRetrieverHandle *handle, const char *dataset_id);

/* Binary persistence for fast cold-start recovery. */
int aegis_retriever_save(const AegisRetrieverHandle *handle, const char *filepath);
AegisRetrieverHandle *aegis_retriever_load(const char *filepath);

#ifdef __cplusplus
}
#endif

#endif /* AEGIS_RETRIEVER_FFI_H */
