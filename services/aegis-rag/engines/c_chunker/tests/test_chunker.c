#define _POSIX_C_SOURCE 200809L

#include "aegis_chunker.h"

#include <assert.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <time.h>

static double now_ms(void) {
    struct timespec ts;
    clock_gettime(CLOCK_MONOTONIC, &ts);
    return (double)ts.tv_sec * 1000.0 + (double)ts.tv_nsec / 1e6;
}

static void test_markdown_and_spans(void) {
    const char *doc =
        "# AegisRAG Policy\n\n"
        "AegisRAG enforces strict zero-hallucination guarantees across all enterprise datasets.\n\n"
        "## Billing Rules\n\n"
        "Enterprise plans cost $499 per month with 99.95% SLA uptime.\n"
        "Invoices are due within 30 calendar days of issue.\n\n"
        "### Refund Window\n\n"
        "Refund requests must be filed within 14 days via support@aegisrag.io.\n";

    AegisChunkConfig cfg = aegis_chunk_default_config();
    cfg.max_bytes = 180;
    cfg.overlap_bytes = 24;
    cfg.mode = AEGIS_CHUNK_MARKDOWN;

    AegisChunkList list;
    int rc = aegis_chunk_buffer("policy.md", doc, strlen(doc), cfg, &list);
    assert(rc == AEGIS_OK);
    assert(list.count >= 3);

    for (size_t i = 0; i < list.count; ++i) {
        const AegisChunk *c = &list.items[i];
        assert(c->end_byte > c->start_byte);
        assert(c->end_byte <= strlen(doc));
        assert(c->text_len == (c->end_byte - c->start_byte));
        assert(memcmp(doc + c->start_byte, c->text, c->text_len) == 0);
        assert(c->chunk_id != 0);
    }

    int found_refund_breadcrumb = 0;
    for (size_t i = 0; i < list.count; ++i) {
        if (strstr(list.items[i].section_path, "Billing Rules > Refund Window") != NULL) {
            found_refund_breadcrumb = 1;
        }
    }
    assert(found_refund_breadcrumb == 1);

    aegis_chunk_list_free(&list);
    printf("[PASS] test_markdown_and_spans\n");
}

static void test_jsonl_records(void) {
    const char *jsonl =
        "{\"sku\":\"AX-100\",\"price\":49.50,\"stock\":12}\n"
        "{\"sku\":\"AX-200\",\"price\":89.00,\"stock\":0}\n"
        "{\"sku\":\"AX-300\",\"price\":129.99,\"stock\":7}\n";

    AegisChunkConfig cfg = aegis_chunk_default_config();
    cfg.max_bytes = 95;
    cfg.mode = AEGIS_CHUNK_AUTO;

    AegisChunkList list;
    int rc = aegis_chunk_buffer("inventory.jsonl", jsonl, strlen(jsonl), cfg, &list);
    assert(rc == AEGIS_OK);
    assert(list.count == 2);
    for (size_t i = 0; i < list.count; ++i) {
        assert(list.items[i].text[0] == '{');
        assert(list.items[i].text[list.items[i].text_len - 1] == '}');
    }
    aegis_chunk_list_free(&list);
    printf("[PASS] test_jsonl_records\n");
}

static void test_pdf_pages_and_sql_rows(void) {
    const char *pdf_text =
        "Section 1: Overview of Warranty Coverage for Series-X Hardware.\f"
        "Section 2: Standard warranty lasts 24 months from purchase date.\f"
        "Section 3: Claims require serial number and original invoice.";

    AegisChunkConfig cfg = aegis_chunk_default_config();
    cfg.mode = AEGIS_CHUNK_AUTO;
    AegisChunkList list;
    int rc = aegis_chunk_buffer("warranty.pdf", pdf_text, strlen(pdf_text), cfg, &list);
    assert(rc == AEGIS_OK);
    assert(list.count == 3);
    assert(strcmp(list.items[0].section_path, "Page 1") == 0);
    assert(strcmp(list.items[1].section_path, "Page 2") == 0);
    assert(strcmp(list.items[2].section_path, "Page 3") == 0);
    aegis_chunk_list_free(&list);

    const char *sql_rows =
        "table=plans | rowid=1 | name=Starter | price_usd=49 | sla=99.5%\n"
        "table=plans | rowid=2 | name=Enterprise | price_usd=499 | sla=99.95%\n";
    cfg.max_bytes = 80;
    cfg.mode = AEGIS_CHUNK_RECORD;
    rc = aegis_chunk_buffer("app.sqlite::plans", sql_rows, strlen(sql_rows), cfg, &list);
    assert(rc == AEGIS_OK);
    assert(list.count == 2);
    assert(strstr(list.items[1].text, "Enterprise") != NULL);
    aegis_chunk_list_free(&list);
    printf("[PASS] test_pdf_pages_and_sql_rows\n");
}

static void benchmark_throughput(void) {
    const char *para =
        "Deterministic retrieval requires exact byte offsets, reproducible chunk IDs, "
        "and strict UTF-8 safe splitting without corrupting multi-byte sequences like "
        "\xE0\xA6\xAC\xE0\xA6\xBE\xE0\xA6\x82\xE0\xA6\xB2\xE0\xA6\xBE or mathematical symbols.\n\n";
    size_t plen = strlen(para);
    size_t reps = 4000;
    size_t total = plen * reps;
    char *buf = (char *)malloc(total + 1);
    assert(buf != NULL);
    for (size_t i = 0; i < reps; ++i) {
        memcpy(buf + i * plen, para, plen);
    }
    buf[total] = '\0';

    AegisChunkConfig cfg = aegis_chunk_default_config();
    cfg.mode = AEGIS_CHUNK_RECURSIVE;
    AegisChunkList list;

    double t0 = now_ms();
    int rc = aegis_chunk_buffer("bench.txt", buf, total, cfg, &list);
    double elapsed = now_ms() - t0;

    assert(rc == AEGIS_OK);
    assert(list.count > 500);
    double mb_per_sec = ((double)total / (1024.0 * 1024.0)) / (elapsed / 1000.0);
    printf("[BENCH] C17 Chunker: %.2f MB -> %zu chunks in %.2f ms (%.1f MB/s)\n",
           (double)total / (1024.0 * 1024.0), list.count, elapsed, mb_per_sec);

    aegis_chunk_list_free(&list);
    free(buf);
}

int main(void) {
    test_markdown_and_spans();
    test_jsonl_records();
    test_pdf_pages_and_sql_rows();
    benchmark_throughput();
    return 0;
}
