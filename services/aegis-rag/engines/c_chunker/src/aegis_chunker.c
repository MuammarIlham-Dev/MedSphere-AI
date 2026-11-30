#define _POSIX_C_SOURCE 200809L

#include "aegis_chunker.h"

#include <ctype.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#ifdef _WIN32
#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#else
#include <fcntl.h>
#include <sys/mman.h>
#include <sys/stat.h>
#include <unistd.h>
#endif

#define FNV1A_OFFSET_BASIS 14695981039346656037ULL
#define FNV1A_PRIME        1099511628211ULL

AegisChunkConfig aegis_chunk_default_config(void) {
    AegisChunkConfig cfg;
    cfg.max_bytes = 1200;
    cfg.overlap_bytes = 160;
    cfg.min_bytes = 40;
    cfg.mode = AEGIS_CHUNK_AUTO;
    return cfg;
}

uint64_t aegis_fnv1a64(const void *data, size_t len) {
    const uint8_t *bytes = (const uint8_t *)data;
    uint64_t hash = FNV1A_OFFSET_BASIS;
    for (size_t i = 0; i < len; ++i) {
        hash ^= (uint64_t)bytes[i];
        hash *= FNV1A_PRIME;
    }
    return hash;
}

static uint64_t compute_chunk_id(
    uint64_t parent_id,
    size_t start_byte,
    size_t end_byte,
    const char *text,
    size_t text_len
) {
    uint64_t hash = FNV1A_OFFSET_BASIS;
    uint64_t meta[3] = { parent_id, (uint64_t)start_byte, (uint64_t)end_byte };
    const uint8_t *m = (const uint8_t *)meta;
    for (size_t i = 0; i < sizeof(meta); ++i) {
        hash ^= (uint64_t)m[i];
        hash *= FNV1A_PRIME;
    }
    const uint8_t *t = (const uint8_t *)text;
    for (size_t i = 0; i < text_len; ++i) {
        hash ^= (uint64_t)t[i];
        hash *= FNV1A_PRIME;
    }
    return hash;
}

static size_t utf8_safe_floor(const char *data, size_t pos, size_t min_pos) {
    if (pos <= min_pos) return min_pos;
    size_t p = pos;
    while (p > min_pos && (((unsigned char)data[p] & 0xC0u) == 0x80u)) {
        --p;
    }
    return p;
}

static bool is_utf8_cont(unsigned char c) {
    return (c & 0xC0u) == 0x80u;
}

static size_t utf8_safe_ceil(const char *data, size_t pos, size_t max_pos) {
    size_t p = pos;
    while (p < max_pos && is_utf8_cont((unsigned char)data[p])) {
        ++p;
    }
    return p;
}

static char *dup_range(const char *src, size_t len) {
    char *buf = (char *)malloc(len + 1);
    if (!buf) return NULL;
    if (len > 0) memcpy(buf, src, len);
    buf[len] = '\0';
    return buf;
}

static int chunk_list_push(
    AegisChunkList *list,
    uint64_t parent_id,
    size_t start_byte,
    size_t end_byte,
    const char *section_path,
    const char *text,
    size_t text_len
) {
    (void)end_byte;
    size_t lead = 0;
    while (lead < text_len && isspace((unsigned char)text[lead])) {
        ++lead;
    }
    size_t trail = text_len;
    while (trail > lead && isspace((unsigned char)text[trail - 1])) {
        --trail;
    }
    if (trail <= lead) {
        return AEGIS_OK;
    }

    size_t trimmed_len = trail - lead;
    size_t adj_start = start_byte + lead;
    size_t adj_end = start_byte + trail;
    const char *trimmed_text = text + lead;

    if (list->count == list->capacity) {
        size_t new_cap = list->capacity == 0 ? 16 : list->capacity * 2;
        AegisChunk *next = (AegisChunk *)realloc(list->items, new_cap * sizeof(AegisChunk));
        if (!next) return AEGIS_ERR_OOM;
        list->items = next;
        list->capacity = new_cap;
    }

    char *text_copy = dup_range(trimmed_text, trimmed_len);
    if (!text_copy) return AEGIS_ERR_OOM;

    const char *sec = section_path ? section_path : "";
    char *sec_copy = dup_range(sec, strlen(sec));
    if (!sec_copy) {
        free(text_copy);
        return AEGIS_ERR_OOM;
    }

    AegisChunk *c = &list->items[list->count];
    c->parent_doc_id = parent_id;
    c->start_byte = adj_start;
    c->end_byte = adj_end;
    c->chunk_index = (uint32_t)list->count;
    c->section_path = sec_copy;
    c->text = text_copy;
    c->text_len = trimmed_len;
    c->chunk_id = compute_chunk_id(parent_id, adj_start, adj_end, text_copy, trimmed_len);
    list->count++;
    return AEGIS_OK;
}

static size_t find_best_split(
    const char *data,
    size_t start,
    size_t limit,
    size_t max_bytes,
    size_t min_bytes
) {
    if (start + max_bytes >= limit) {
        return limit;
    }

    size_t hard_end = utf8_safe_floor(data, start + max_bytes, start + 1);
    size_t search_floor = start + min_bytes;
    if (search_floor > hard_end) {
        search_floor = start + (hard_end - start) / 2;
    }

    for (size_t i = hard_end; i > search_floor + 1; --i) {
        if (data[i - 1] == '\n' && data[i - 2] == '\n') return i;
    }
    for (size_t i = hard_end; i > search_floor + 1; --i) {
        char prev = data[i - 2];
        char cur = data[i - 1];
        if ((prev == '.' || prev == '!' || prev == '?') &&
            (cur == ' ' || cur == '\n' || cur == '\t' || cur == '\r')) {
            return i;
        }
    }
    for (size_t i = hard_end; i > search_floor; --i) {
        if (data[i - 1] == '\n') return i;
    }
    for (size_t i = hard_end; i > search_floor; --i) {
        if (data[i - 1] == ' ' || data[i - 1] == '\t') return i;
    }
    return hard_end;
}

static int chunk_recursive_span(
    uint64_t parent_id,
    const char *data,
    size_t span_start,
    size_t span_end,
    const char *section_path,
    AegisChunkConfig cfg,
    AegisChunkList *out
) {
    size_t pos = span_start;
    while (pos < span_end) {
        while (pos < span_end && isspace((unsigned char)data[pos])) {
            ++pos;
        }
        if (pos >= span_end) break;

        size_t end = find_best_split(data, pos, span_end, cfg.max_bytes, cfg.min_bytes);
        if (end <= pos) {
            end = utf8_safe_ceil(data, pos + 1, span_end);
        }

        int rc = chunk_list_push(out, parent_id, pos, end, section_path, data + pos, end - pos);
        if (rc != AEGIS_OK) return rc;

        if (end >= span_end) break;

        size_t overlap = cfg.overlap_bytes;
        if (overlap >= (end - pos)) {
            overlap = (end - pos) / 4;
        }
        size_t next_pos = end - overlap;
        if (next_pos <= pos) {
            next_pos = end;
        } else {
            next_pos = utf8_safe_ceil(data, next_pos, end);
            size_t scan = next_pos;
            while (scan < end && !isspace((unsigned char)data[scan])) {
                ++scan;
            }
            if (scan < end && (scan - next_pos) < 48) {
                next_pos = scan + 1;
            }
        }
        pos = next_pos;
    }
    return AEGIS_OK;
}

static bool has_suffix_ci(const char *str, const char *suffix) {
    if (!str || !suffix) return false;
    size_t slen = strlen(str);
    size_t xlen = strlen(suffix);
    if (slen < xlen) return false;
    for (size_t i = 0; i < xlen; ++i) {
        if (tolower((unsigned char)str[slen - xlen + i]) !=
            tolower((unsigned char)suffix[i])) {
            return false;
        }
    }
    return true;
}

static AegisChunkMode detect_mode(const char *source_id, const char *data, size_t len) {
    if (has_suffix_ci(source_id, ".pdf")) {
        return AEGIS_CHUNK_PDF_PAGES;
    }
    if (has_suffix_ci(source_id, ".md") || has_suffix_ci(source_id, ".markdown")) {
        return AEGIS_CHUNK_MARKDOWN;
    }
    if (has_suffix_ci(source_id, ".jsonl") || has_suffix_ci(source_id, ".ndjson") ||
        has_suffix_ci(source_id, ".csv") || has_suffix_ci(source_id, ".tsv") ||
        has_suffix_ci(source_id, ".sqlite") || has_suffix_ci(source_id, ".db")) {
        return AEGIS_CHUNK_RECORD;
    }
    /* Detect form-feed page breaks from PDF text extraction */
    for (size_t i = 0; i < len && i < 8192; ++i) {
        if (data[i] == '\f') return AEGIS_CHUNK_PDF_PAGES;
    }
    size_t probe = len < 512 ? len : 512;
    size_t md_headings = 0;
    size_t json_lines = 0;
    bool at_line_start = true;
    for (size_t i = 0; i < probe; ++i) {
        if (at_line_start) {
            if (data[i] == '#') md_headings++;
            else if (data[i] == '{') json_lines++;
            at_line_start = false;
        }
        if (data[i] == '\n') at_line_start = true;
    }
    if (md_headings >= 1) return AEGIS_CHUNK_MARKDOWN;
    if (json_lines >= 2) return AEGIS_CHUNK_RECORD;
    return AEGIS_CHUNK_RECURSIVE;
}

static void build_section_breadcrumb(char headings[6][128], char *out, size_t out_cap) {
    out[0] = '\0';
    size_t used = 0;
    for (int lvl = 0; lvl < 6; ++lvl) {
        if (headings[lvl][0] == '\0') continue;
        size_t hlen = strlen(headings[lvl]);
        const char *sep = used > 0 ? " > " : "";
        size_t slen = strlen(sep);
        if (used + slen + hlen + 1 >= out_cap) break;
        memcpy(out + used, sep, slen);
        used += slen;
        memcpy(out + used, headings[lvl], hlen);
        used += hlen;
        out[used] = '\0';
    }
}

static int chunk_markdown(
    uint64_t parent_id,
    const char *data,
    size_t len,
    AegisChunkConfig cfg,
    AegisChunkList *out
) {
    char headings[6][128];
    memset(headings, 0, sizeof(headings));
    char breadcrumb[512];
    breadcrumb[0] = '\0';

    size_t sec_start = 0;
    size_t pos = 0;
    bool in_fence = false;

    while (pos < len) {
        size_t line_start = pos;
        size_t line_end = pos;
        while (line_end < len && data[line_end] != '\n') {
            ++line_end;
        }
        size_t next_pos = (line_end < len) ? (line_end + 1) : len;
        size_t line_len = line_end - line_start;

        if (line_len >= 3 &&
            ((data[line_start] == '`' && data[line_start + 1] == '`' && data[line_start + 2] == '`') ||
             (data[line_start] == '~' && data[line_start + 1] == '~' && data[line_start + 2] == '~'))) {
            in_fence = !in_fence;
        }

        if (!in_fence && line_len >= 2 && data[line_start] == '#') {
            int level = 0;
            while (level < 6 && (size_t)level < line_len && data[line_start + (size_t)level] == '#') {
                level++;
            }
            if (level >= 1 && level <= 6 && (size_t)level < line_len && data[line_start + (size_t)level] == ' ') {
                if (line_start > sec_start) {
                    int rc = chunk_recursive_span(parent_id, data, sec_start, line_start, breadcrumb, cfg, out);
                    if (rc != AEGIS_OK) return rc;
                }

                size_t title_start = line_start + (size_t)level + 1;
                while (title_start < line_end && data[title_start] == ' ') title_start++;
                size_t title_end = line_end;
                while (title_end > title_start && (data[title_end - 1] == '\r' || data[title_end - 1] == ' ' || data[title_end - 1] == '#')) {
                    title_end--;
                }
                size_t tlen = title_end - title_start;
                if (tlen >= sizeof(headings[0])) tlen = sizeof(headings[0]) - 1;
                memcpy(headings[level - 1], data + title_start, tlen);
                headings[level - 1][tlen] = '\0';
                for (int clr = level; clr < 6; ++clr) {
                    headings[clr][0] = '\0';
                }
                build_section_breadcrumb(headings, breadcrumb, sizeof(breadcrumb));
                sec_start = line_start;
            }
        }
        pos = next_pos;
    }

    if (len > sec_start) {
        return chunk_recursive_span(parent_id, data, sec_start, len, breadcrumb, cfg, out);
    }
    return AEGIS_OK;
}

static int chunk_pdf_pages(
    uint64_t parent_id,
    const char *data,
    size_t len,
    AegisChunkConfig cfg,
    AegisChunkList *out
) {
    /* Split strictly on form-feed ('\f') page boundaries so citations carry exact Page N */
    size_t page_num = 1;
    size_t page_start = 0;
    char page_label[64];

    for (size_t i = 0; i <= len; ++i) {
        if (i == len || data[i] == '\f') {
            if (i > page_start) {
                snprintf(page_label, sizeof(page_label), "Page %zu", page_num);
                int rc = chunk_recursive_span(parent_id, data, page_start, i, page_label, cfg, out);
                if (rc != AEGIS_OK) return rc;
            }
            page_num++;
            page_start = i + 1;
        }
    }
    return AEGIS_OK;
}

static int chunk_records(
    uint64_t parent_id,
    const char *data,
    size_t len,
    AegisChunkConfig cfg,
    AegisChunkList *out
) {
    size_t pos = 0;
    size_t batch_start = 0;
    size_t batch_end = 0;

    while (pos < len) {
        size_t line_start = pos;
        size_t line_end = pos;
        while (line_end < len && data[line_end] != '\n') {
            ++line_end;
        }
        if (line_end < len) ++line_end;

        size_t line_len = line_end - line_start;
        if (batch_end == batch_start) {
            batch_start = line_start;
            batch_end = line_end;
        } else if ((batch_end - batch_start) + line_len <= cfg.max_bytes) {
            batch_end = line_end;
        } else {
            int rc = chunk_list_push(out, parent_id, batch_start, batch_end, "records",
                                     data + batch_start, batch_end - batch_start);
            if (rc != AEGIS_OK) return rc;
            batch_start = line_start;
            batch_end = line_end;
        }
        pos = line_end;
    }

    if (batch_end > batch_start) {
        return chunk_list_push(out, parent_id, batch_start, batch_end, "records",
                               data + batch_start, batch_end - batch_start);
    }
    return AEGIS_OK;
}

int aegis_chunk_buffer(
    const char *source_id,
    const char *data,
    size_t len,
    AegisChunkConfig cfg,
    AegisChunkList *out
) {
    if (!source_id || (!data && len > 0) || !out) {
        return AEGIS_ERR_INVALID_ARG;
    }
    memset(out, 0, sizeof(*out));
    if (len == 0) return AEGIS_OK;

    if (cfg.max_bytes < 64) cfg.max_bytes = 64;
    if (cfg.min_bytes == 0 || cfg.min_bytes >= cfg.max_bytes) {
        cfg.min_bytes = cfg.max_bytes / 4;
    }

    uint64_t parent_id = aegis_fnv1a64(source_id, strlen(source_id));
    AegisChunkMode mode = cfg.mode == AEGIS_CHUNK_AUTO
                              ? detect_mode(source_id, data, len)
                              : cfg.mode;

    int rc = AEGIS_OK;
    if (mode == AEGIS_CHUNK_MARKDOWN) {
        rc = chunk_markdown(parent_id, data, len, cfg, out);
    } else if (mode == AEGIS_CHUNK_PDF_PAGES) {
        rc = chunk_pdf_pages(parent_id, data, len, cfg, out);
    } else if (mode == AEGIS_CHUNK_RECORD) {
        rc = chunk_records(parent_id, data, len, cfg, out);
    } else {
        rc = chunk_recursive_span(parent_id, data, 0, len, "", cfg, out);
    }

    if (rc != AEGIS_OK) {
        aegis_chunk_list_free(out);
    }
    return rc;
}

int aegis_chunk_file(
    const char *source_id,
    const char *filepath,
    AegisChunkConfig cfg,
    AegisChunkList *out
) {
    if (!source_id || !filepath || !out) {
        return AEGIS_ERR_INVALID_ARG;
    }
#ifdef _WIN32
    HANDLE hFile = CreateFileA(
        filepath, GENERIC_READ, FILE_SHARE_READ, NULL,
        OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, NULL
    );
    if (hFile == INVALID_HANDLE_VALUE) {
        return AEGIS_ERR_IO;
    }

    LARGE_INTEGER li_size;
    if (!GetFileSizeEx(hFile, &li_size) || li_size.QuadPart < 0) {
        CloseHandle(hFile);
        return AEGIS_ERR_IO;
    }
    if (li_size.QuadPart == 0) {
        CloseHandle(hFile);
        memset(out, 0, sizeof(*out));
        return AEGIS_OK;
    }

    size_t file_size = (size_t)li_size.QuadPart;
    HANDLE hMap = CreateFileMappingA(hFile, NULL, PAGE_READONLY, 0, 0, NULL);
    if (hMap == NULL) {
        CloseHandle(hFile);
        return AEGIS_ERR_IO;
    }

    void *mapped = MapViewOfFile(hMap, FILE_MAP_READ, 0, 0, file_size);
    CloseHandle(hMap);
    CloseHandle(hFile);
    if (mapped == NULL) {
        return AEGIS_ERR_IO;
    }

    int rc = aegis_chunk_buffer(source_id, (const char *)mapped, file_size, cfg, out);
    UnmapViewOfFile(mapped);
    return rc;
#else
    int fd = open(filepath, O_RDONLY);
    if (fd < 0) return AEGIS_ERR_IO;

    struct stat st;
    if (fstat(fd, &st) != 0) {
        close(fd);
        return AEGIS_ERR_IO;
    }
    if (st.st_size == 0) {
        close(fd);
        memset(out, 0, sizeof(*out));
        return AEGIS_OK;
    }

    size_t file_size = (size_t)st.st_size;
    void *mapped = mmap(NULL, file_size, PROT_READ, MAP_PRIVATE, fd, 0);
    close(fd);
    if (mapped == MAP_FAILED) {
        return AEGIS_ERR_IO;
    }

    int rc = aegis_chunk_buffer(source_id, (const char *)mapped, file_size, cfg, out);
    munmap(mapped, file_size);
    return rc;
#endif
}

void aegis_chunk_list_free(AegisChunkList *list) {
    if (!list) return;
    for (size_t i = 0; i < list->count; ++i) {
        free(list->items[i].section_path);
        free(list->items[i].text);
    }
    free(list->items);
    list->items = NULL;
    list->count = 0;
    list->capacity = 0;
}
