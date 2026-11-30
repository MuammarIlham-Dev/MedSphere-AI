fn main() {
    println!("cargo:rerun-if-changed=../../engines/c_chunker/include/aegis_chunker.h");
    println!("cargo:rerun-if-changed=../../engines/c_chunker/src/aegis_chunker.c");
    println!("cargo:rerun-if-changed=../../engines/cpp_retriever/include/aegis_retriever_ffi.h");
    println!("cargo:rerun-if-changed=../../engines/cpp_retriever/include/aegis_retriever.hpp");
    println!("cargo:rerun-if-changed=../../engines/cpp_retriever/src/aegis_retriever.cpp");

    /* 1. Compile C17 deterministic chunker -> libaegis_chunker.a */
    cc::Build::new()
        .file("../../engines/c_chunker/src/aegis_chunker.c")
        .include("../../engines/c_chunker/include")
        .flag_if_supported("-std=c17")
        .flag_if_supported("-O3")
        .flag_if_supported("-Wall")
        .flag_if_supported("-Wextra")
        .compile("aegis_chunker");

    /* 2. Compile C++20 hybrid HNSW + BM25 retriever -> libaegis_retriever.a */
    cc::Build::new()
        .cpp(true)
        .file("../../engines/cpp_retriever/src/aegis_retriever.cpp")
        .include("../../engines/cpp_retriever/include")
        .flag_if_supported("-std=c++20")
        .flag_if_supported("-O3")
        .flag_if_supported("-Wall")
        .flag_if_supported("-Wextra")
        .compile("aegis_retriever");
}
