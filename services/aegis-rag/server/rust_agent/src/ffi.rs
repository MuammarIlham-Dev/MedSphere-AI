use std::ffi::{CStr, CString};
use std::os::raw::{c_char, c_float, c_int};
use std::ptr;

use serde::Serialize;
use thiserror::Error;

#[derive(Debug, Error)]
pub enum FfiError {
    #[error("invalid string containing interior NUL byte")]
    NulByte(#[from] std::ffi::NulError),
    #[error("native C17 chunker failed with code {0}")]
    ChunkerFailed(c_int),
    #[error("native C++20 retriever failed with code {0}")]
    RetrieverFailed(c_int),
    #[error("failed to initialize native retriever handle")]
    InitFailed,
}

/* =================== C17 CHUNKER FFI =================== */

#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub enum AegisChunkMode {
    Auto = 0,
    Markdown = 1,
    Record = 2,
    Recursive = 3,
    PdfPages = 4,
}

#[repr(C)]
#[derive(Clone, Copy, Debug)]
pub struct AegisChunkConfig {
    pub max_bytes: usize,
    pub overlap_bytes: usize,
    pub min_bytes: usize,
    pub mode: AegisChunkMode,
}

#[repr(C)]
struct RawAegisChunk {
    chunk_id: u64,
    parent_doc_id: u64,
    start_byte: usize,
    end_byte: usize,
    chunk_index: u32,
    section_path: *mut c_char,
    text: *mut c_char,
    text_len: usize,
}

#[repr(C)]
struct RawAegisChunkList {
    items: *mut RawAegisChunk,
    count: usize,
    capacity: usize,
}

extern "C" {
    fn aegis_chunk_default_config() -> AegisChunkConfig;
    fn aegis_chunk_buffer(
        source_id: *const c_char,
        data: *const c_char,
        len: usize,
        cfg: AegisChunkConfig,
        out: *mut RawAegisChunkList,
    ) -> c_int;
    fn aegis_chunk_list_free(list: *mut RawAegisChunkList);
}

#[derive(Debug, Clone, Serialize)]
pub struct Chunk {
    pub chunk_id: u64,
    pub parent_doc_id: u64,
    pub start_byte: usize,
    pub end_byte: usize,
    pub chunk_index: u32,
    pub section_path: String,
    pub text: String,
}

pub fn chunk_text(
    source_id: &str,
    content: &str,
    max_bytes: Option<usize>,
    overlap_bytes: Option<usize>,
    mode: AegisChunkMode,
) -> Result<Vec<Chunk>, FfiError> {
    let c_source = CString::new(source_id)?;
    let mut cfg = unsafe { aegis_chunk_default_config() };
    if let Some(mb) = max_bytes {
        cfg.max_bytes = mb;
    }
    if let Some(ob) = overlap_bytes {
        cfg.overlap_bytes = ob;
    }
    cfg.mode = mode;

    let mut raw_list = RawAegisChunkList {
        items: ptr::null_mut(),
        count: 0,
        capacity: 0,
    };

    let rc = unsafe {
        aegis_chunk_buffer(
            c_source.as_ptr(),
            content.as_ptr() as *const c_char,
            content.len(),
            cfg,
            &mut raw_list,
        )
    };
    if rc != 0 {
        return Err(FfiError::ChunkerFailed(rc));
    }

    let mut chunks = Vec::with_capacity(raw_list.count);
    unsafe {
        if !raw_list.items.is_null() && raw_list.count > 0 {
            let slice = std::slice::from_raw_parts(raw_list.items, raw_list.count);
            for item in slice {
                let sec = if item.section_path.is_null() {
                    String::new()
                } else {
                    CStr::from_ptr(item.section_path).to_string_lossy().into_owned()
                };
                let txt = if item.text.is_null() {
                    String::new()
                } else {
                    CStr::from_ptr(item.text).to_string_lossy().into_owned()
                };
                chunks.push(Chunk {
                    chunk_id: item.chunk_id,
                    parent_doc_id: item.parent_doc_id,
                    start_byte: item.start_byte,
                    end_byte: item.end_byte,
                    chunk_index: item.chunk_index,
                    section_path: sec,
                    text: txt,
                });
            }
        }
        aegis_chunk_list_free(&mut raw_list);
    }

    Ok(chunks)
}

/* =================== C++20 HYBRID RETRIEVER FFI =================== */

#[repr(C)]
struct AegisRetrieverHandle {
    _private: [u8; 0],
}

#[repr(C)]
struct RawAegisSearchHit {
    chunk_id: u64,
    dense_score: c_float,
    sparse_score: c_float,
    fused_score: c_float,
    start_byte: usize,
    end_byte: usize,
    dataset_id: *mut c_char,
    source_id: *mut c_char,
    section_path: *mut c_char,
    text: *mut c_char,
}

#[repr(C)]
struct RawAegisSearchResult {
    hits: *mut RawAegisSearchHit,
    count: usize,
    abstained: c_int,
}

extern "C" {
    fn aegis_retriever_create(
        dim: usize,
        hnsw_m: usize,
        ef_construction: usize,
    ) -> *mut AegisRetrieverHandle;
    fn aegis_retriever_destroy(handle: *mut AegisRetrieverHandle);
    fn aegis_retriever_upsert(
        handle: *mut AegisRetrieverHandle,
        dataset_id: *const c_char,
        chunk_id: u64,
        source_id: *const c_char,
        section_path: *const c_char,
        text: *const c_char,
        start_byte: usize,
        end_byte: usize,
        vector: *const c_float,
        dim: usize,
    ) -> c_int;
    fn aegis_retriever_search(
        handle: *mut AegisRetrieverHandle,
        dataset_id: *const c_char,
        query_text: *const c_char,
        query_vector: *const c_float,
        dim: usize,
        top_k: usize,
        min_dense_score: c_float,
        min_sparse_score: c_float,
        rrf_k: c_float,
        out_result: *mut RawAegisSearchResult,
    ) -> c_int;
    fn aegis_retriever_result_free(result: *mut RawAegisSearchResult);
    fn aegis_retriever_count(
        handle: *const AegisRetrieverHandle,
        dataset_id: *const c_char,
    ) -> usize;
    fn aegis_retriever_save(
        handle: *const AegisRetrieverHandle,
        filepath: *const c_char,
    ) -> c_int;
    fn aegis_retriever_load(filepath: *const c_char) -> *mut AegisRetrieverHandle;
}

#[derive(Debug, Clone, Serialize)]
pub struct RetrievedChunk {
    pub chunk_id: u64,
    pub dense_score: f32,
    pub sparse_score: f32,
    pub fused_score: f32,
    pub start_byte: usize,
    pub end_byte: usize,
    pub dataset_id: String,
    pub source_id: String,
    pub section_path: String,
    pub text: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct RetrievalOutcome {
    pub hits: Vec<RetrievedChunk>,
    pub abstained: bool,
}

pub struct NativeRetriever {
    handle: *mut AegisRetrieverHandle,
    dim: usize,
}

unsafe impl Send for NativeRetriever {}
unsafe impl Sync for NativeRetriever {}

impl NativeRetriever {
    pub fn new(dim: usize, hnsw_m: usize, ef_construction: usize) -> Result<Self, FfiError> {
        let handle = unsafe { aegis_retriever_create(dim, hnsw_m, ef_construction) };
        if handle.is_null() {
            return Err(FfiError::InitFailed);
        }
        Ok(Self { handle, dim })
    }

    pub fn load_or_create(
        filepath: &str,
        dim: usize,
        hnsw_m: usize,
        ef_construction: usize,
    ) -> Result<Self, FfiError> {
        let c_path = CString::new(filepath)?;
        let handle = unsafe { aegis_retriever_load(c_path.as_ptr()) };
        if !handle.is_null() {
            return Ok(Self { handle, dim });
        }
        Self::new(dim, hnsw_m, ef_construction)
    }

    pub fn dim(&self) -> usize {
        self.dim
    }

    pub fn upsert(
        &self,
        dataset_id: &str,
        chunk: &Chunk,
        source_id: &str,
        vector: &[f32],
    ) -> Result<(), FfiError> {
        let c_ds = CString::new(dataset_id)?;
        let c_src = CString::new(source_id)?;
        let c_sec = CString::new(chunk.section_path.as_str())?;
        let c_txt = CString::new(chunk.text.as_str())?;

        let rc = unsafe {
            aegis_retriever_upsert(
                self.handle,
                c_ds.as_ptr(),
                chunk.chunk_id,
                c_src.as_ptr(),
                c_sec.as_ptr(),
                c_txt.as_ptr(),
                chunk.start_byte,
                chunk.end_byte,
                vector.as_ptr(),
                vector.len(),
            )
        };
        if rc != 0 {
            return Err(FfiError::RetrieverFailed(rc));
        }
        Ok(())
    }

    pub fn search(
        &self,
        dataset_id: &str,
        query_text: &str,
        query_vector: Option<&[f32]>,
        top_k: usize,
        min_dense_score: f32,
        min_sparse_score: f32,
        rrf_k: f32,
    ) -> Result<RetrievalOutcome, FfiError> {
        let c_ds = CString::new(dataset_id)?;
        let c_q = CString::new(query_text)?;
        let (v_ptr, v_len) = match query_vector {
            Some(v) => (v.as_ptr(), v.len()),
            None => (ptr::null(), 0),
        };

        let mut raw = RawAegisSearchResult {
            hits: ptr::null_mut(),
            count: 0,
            abstained: 1,
        };

        let rc = unsafe {
            aegis_retriever_search(
                self.handle,
                c_ds.as_ptr(),
                c_q.as_ptr(),
                v_ptr,
                v_len,
                top_k,
                min_dense_score,
                min_sparse_score,
                rrf_k,
                &mut raw,
            )
        };
        if rc != 0 {
            return Err(FfiError::RetrieverFailed(rc));
        }

        let abstained = raw.abstained != 0;
        let mut hits = Vec::with_capacity(raw.count);
        unsafe {
            if !raw.hits.is_null() && raw.count > 0 {
                let slice = std::slice::from_raw_parts(raw.hits, raw.count);
                for h in slice {
                    let s = |p: *mut c_char| -> String {
                        if p.is_null() {
                            String::new()
                        } else {
                            CStr::from_ptr(p).to_string_lossy().into_owned()
                        }
                    };
                    hits.push(RetrievedChunk {
                        chunk_id: h.chunk_id,
                        dense_score: h.dense_score,
                        sparse_score: h.sparse_score,
                        fused_score: h.fused_score,
                        start_byte: h.start_byte,
                        end_byte: h.end_byte,
                        dataset_id: s(h.dataset_id),
                        source_id: s(h.source_id),
                        section_path: s(h.section_path),
                        text: s(h.text),
                    });
                }
            }
            aegis_retriever_result_free(&mut raw);
        }

        Ok(RetrievalOutcome { hits, abstained })
    }

    pub fn count(&self, dataset_id: Option<&str>) -> Result<usize, FfiError> {
        match dataset_id {
            Some(ds) => {
                let c_ds = CString::new(ds)?;
                Ok(unsafe { aegis_retriever_count(self.handle, c_ds.as_ptr()) })
            }
            None => Ok(unsafe { aegis_retriever_count(self.handle, ptr::null()) }),
        }
    }

    pub fn save(&self, filepath: &str) -> Result<(), FfiError> {
        let c_path = CString::new(filepath)?;
        let rc = unsafe { aegis_retriever_save(self.handle, c_path.as_ptr()) };
        if rc != 0 {
            return Err(FfiError::RetrieverFailed(rc));
        }
        Ok(())
    }
}

impl Drop for NativeRetriever {
    fn drop(&mut self) {
        if !self.handle.is_null() {
            unsafe { aegis_retriever_destroy(self.handle) };
            self.handle = ptr::null_mut();
        }
    }
}
