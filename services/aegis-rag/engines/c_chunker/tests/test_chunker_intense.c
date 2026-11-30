#define _POSIX_C_SOURCE 200809L

#include "aegis_chunker.h"

#include <assert.h>
#include <stdbool.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

/* Strict RFC-3629 UTF-8 validator */
static bool is_valid_utf8(const char *s, size_t len) {
    size_t i = 0;
    while (i < len) {
        unsigned char c = (unsigned char)s[i];
        if (c <= 0x7F) {
            i += 1;
        } else if ((c & 0xE0) == 0xC0) {
            if (i + 1 >= len || ((unsigned char)s[i + 1] & 0xC0) != 0x80) return false;
            i += 2;
        } else if ((c & 0xF0) == 0xE0) {
            if (i + 2 >= len ||
                ((unsigned char)s[i + 1] & 0xC0) != 0x80 ||
                ((unsigned char)s[i + 2] & 0xC0) != 0x80) return false;
            i += 3;
        } else if ((c & 0xF8) == 0xF0) {
            if (i + 3 >= len ||
                ((unsigned char)s[i + 1] & 0xC0) != 0x80 ||
                ((unsigned char)s[i + 2] & 0xC0) != 0x80 ||
                ((unsigned char)s[i + 3] & 0xC0) != 0x80) return false;
            i += 4;
        } else {
            return false;
        }
    }
    return true;
}

static void test_edge_and_null_inputs(void) {
    AegisChunkConfig cfg = aegis_chunk_default_config();
    AegisChunkList list;

    assert(aegis_chunk_buffer(NULL, "hi", 2, cfg, &list) == AEGIS_ERR_INVALID_ARG);
    assert(aegis_chunk_buffer("a.txt", NULL, 5, cfg, &list) == AEGIS_ERR_INVALID_ARG);
    assert(aegis_chunk_buffer("a.txt", "hi", 2, cfg, NULL) == AEGIS_ERR_INVALID_ARG);

    /* Empty & whitespace-only buffers */
    assert(aegis_chunk_buffer("empty.txt", "", 0, cfg, &list) == AEGIS_OK);
    assert(list.count == 0);
    aegis_chunk_list_free(&list);

    const char *ws = "   \n\t\r\n   ";
    assert(aegis_chunk_buffer("ws.txt", ws, strlen(ws), cfg, &list) == AEGIS_OK);
    assert(list.count == 0);
    aegis_chunk_list_free(&list);

    /* Single-byte document */
    assert(aegis_chunk_buffer("one.txt", "X", 1, cfg, &list) == AEGIS_OK);
    assert(list.count == 1);
    assert(strcmp(list.items[0].text, "X") == 0);
    assert(list.items[0].start_byte == 0 && list.items[0].end_byte == 1);
    aegis_chunk_list_free(&list);

    printf("[PASS] C17 edge & null input validation\n");
}

static void test_utf8_torture_tiny_windows(void) {
    /* Mix of 3-byte Bengali, 2-byte Arabic/Latin, 4-byte emoji, no spaces to force hard cuts */
    const char *unit = "\xE0\xA6\xAC\xE0\xA6\xBE\xE0\xA6\x82\xE0\xA6\xB2\xE0\xA6\xBE"
                       "\xF0\x9F\x9A\x80\xF0\x9F\x94\xA5\xCE\xB1\xCE\xB2\xCE\xB3";
    size_t ulen = strlen(unit);
    size_t reps = 200;
    char *buf = (char *)malloc(ulen * reps + 1);
    assert(buf != NULL);
    for (size_t i = 0; i < reps; ++i) memcpy(buf + i * ulen, unit, ulen);
    buf[ulen * reps] = '\0';

    AegisChunkConfig cfg = aegis_chunk_default_config();
    cfg.max_bytes = 64;   /* Minimum window, forces hard UTF-8 cuts */
    cfg.overlap_bytes = 17;
    cfg.mode = AEGIS_CHUNK_RECURSIVE;

    AegisChunkList list;
    assert(aegis_chunk_buffer("utf8_torture.txt", buf, ulen * reps, cfg, &list) == AEGIS_OK);
    assert(list.count > 50);

    for (size_t i = 0; i < list.count; ++i) {
        const AegisChunk *c = &list.items[i];
        assert(is_valid_utf8(c->text, c->text_len));
        assert(c->end_byte > c->start_byte);
        assert(memcmp(buf + c->start_byte, c->text, c->text_len) == 0);
    }

    aegis_chunk_list_free(&list);
    free(buf);
    printf("[PASS] C17 UTF-8 torture test (zero corrupted codepoints across tiny 64B cuts)\n");
}

static void test_markdown_code_fence_immunity(void) {
    const char *md =
        "# Real Title\n"
        "Intro text.\n"
        "```python\n"
        "# Fake Heading Inside Code Block\n"
        "x = 1\n"
        "```\n"
        "Still under real title.\n"
        "## Real Subheading\n"
        "Subheading body.\n";

    AegisChunkConfig cfg = aegis_chunk_default_config();
    cfg.mode = AEGIS_CHUNK_MARKDOWN;
    AegisChunkList list;
    assert(aegis_chunk_buffer("code.md", md, strlen(md), cfg, &list) == AEGIS_OK);

    for (size_t i = 0; i < list.count; ++i) {
        assert(strstr(list.items[i].section_path, "Fake Heading") == NULL);
    }
    int saw_sub = 0;
    for (size_t i = 0; i < list.count; ++i) {
        if (strcmp(list.items[i].section_path, "Real Title > Real Subheading") == 0) {
            saw_sub = 1;
        }
    }
    assert(saw_sub == 1);
    aegis_chunk_list_free(&list);
    printf("[PASS] C17 Markdown fenced code-block immunity\n");
}

static void test_pdf_empty_pages_and_mmap_file(void) {
    /* Page 1 has text, Page 2 is blank, Page 3 has text */
    const char *pdf = "Page one content.\f\fPage three content.";
    AegisChunkConfig cfg = aegis_chunk_default_config();
    cfg.mode = AEGIS_CHUNK_PDF_PAGES;
    AegisChunkList list;
    assert(aegis_chunk_buffer("sparse.pdf", pdf, strlen(pdf), cfg, &list) == AEGIS_OK);
    assert(list.count == 2);
    assert(strcmp(list.items[0].section_path, "Page 1") == 0);
    assert(strcmp(list.items[1].section_path, "Page 3") == 0);
    aegis_chunk_list_free(&list);

    /* Real mmap file ingestion */
#ifdef _WIN32
    const char *tmp_dir = getenv("TEMP");
    if (!tmp_dir || !tmp_dir[0]) tmp_dir = ".";
#else
    const char *tmp_dir = "/tmp";
#endif
    char tmp[1024];
    char missing_tmp[1024];
    int n1 = snprintf(tmp, sizeof(tmp), "%s/aegis_mmap_test.md", tmp_dir);
    int n2 = snprintf(missing_tmp, sizeof(missing_tmp), "%s/does_not_exist_aegis.md", tmp_dir);
    assert(n1 > 0 && (size_t)n1 < sizeof(tmp));
    assert(n2 > 0 && (size_t)n2 < sizeof(missing_tmp));

    FILE *fp = fopen(tmp, "wb");
    assert(fp != NULL);
    fputs("# MMap Test\nExact byte span verification via POSIX mmap.\n", fp);
    fclose(fp);

    cfg.mode = AEGIS_CHUNK_AUTO;
    assert(aegis_chunk_file("mmap.md", tmp, cfg, &list) == AEGIS_OK);
    assert(list.count == 1);
    assert(strcmp(list.items[0].section_path, "MMap Test") == 0);
    aegis_chunk_list_free(&list);
    remove(tmp);

    assert(aegis_chunk_file("missing.md", missing_tmp, cfg, &list) == AEGIS_ERR_IO);
    printf("[PASS] C17 PDF blank-page numbering & POSIX mmap file ingestion\n");
}

int main(void) {
    test_edge_and_null_inputs();
    test_utf8_torture_tiny_windows();
    test_markdown_code_fence_immunity();
    test_pdf_empty_pages_and_mmap_file();
    printf("[ALL C17 INTENSE TESTS PASSED]\n");
    return 0;
}
