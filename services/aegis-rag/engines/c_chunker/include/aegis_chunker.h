#ifndef AEGIS_CHUNKER_H
#define AEGIS_CHUNKER_H

#include <stddef.h>
#include <stdint.h>

#ifdef __cplusplus
extern "C" {
#endif

typedef enum {
    AEGIS_CHUNK_AUTO = 0,
    AEGIS_CHUNK_MARKDOWN = 1,
    AEGIS_CHUNK_RECORD = 2,
    AEGIS_CHUNK_RECURSIVE = 3,
    AEGIS_CHUNK_PDF_PAGES = 4
} AegisChunkMode;

typedef struct {
    size_t max_bytes;
    size_t overlap_bytes;
    size_t min_bytes;
    AegisChunkMode mode;
} AegisChunkConfig;

typedef struct {
    uint64_t chunk_id;
    uint64_t parent_doc_id;
    size_t start_byte;
    size_t end_byte;
    uint32_t chunk_index;
    char *section_path;
    char *text;
    size_t text_len;
} AegisChunk;

typedef struct {
    AegisChunk *items;
    size_t count;
    size_t capacity;
} AegisChunkList;

/* Status codes */
#define AEGIS_OK 0
#define AEGIS_ERR_INVALID_ARG -1
#define AEGIS_ERR_OOM -2
#define AEGIS_ERR_IO -3

AegisChunkConfig aegis_chunk_default_config(void);
uint64_t aegis_fnv1a64(const void *data, size_t len);

int aegis_chunk_buffer(
    const char *source_id,
    const char *data,
    size_t len,
    AegisChunkConfig cfg,
    AegisChunkList *out
);

int aegis_chunk_file(
    const char *source_id,
    const char *filepath,
    AegisChunkConfig cfg,
    AegisChunkList *out
);

void aegis_chunk_list_free(AegisChunkList *list);

#ifdef __cplusplus
}
#endif

#endif /* AEGIS_CHUNKER_H */
