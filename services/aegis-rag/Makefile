CC      := gcc
CXX     := g++
CFLAGS  := -std=c17 -O3 -Wall -Wextra -Werror -Iengines/c_chunker/include
CXXFLAGS:= -std=c++20 -O3 -Wall -Wextra -Werror -Iengines/cpp_retriever/include

ifeq ($(OS),Windows_NT)
EXE         := .exe
RUN_CHUNKER := engines\c_chunker\test_chunker$(EXE)
RUN_RET     := engines\cpp_retriever\test_retriever$(EXE)
RUN_CHUNKER_I := engines\c_chunker\test_chunker_intense$(EXE)
RUN_RET_I     := engines\cpp_retriever\test_retriever_intense$(EXE)
RM_NATIVE   := cmd /C "del /F /Q engines\c_chunker\*.o engines\c_chunker\*.a engines\c_chunker\test_chunker$(EXE) engines\cpp_retriever\*.o engines\cpp_retriever\*.a engines\cpp_retriever\test_retriever$(EXE) 2>NUL & exit /B 0"
RM_INTENSE  := cmd /C "del /F /Q engines\c_chunker\test_chunker_intense$(EXE) engines\cpp_retriever\test_retriever_intense$(EXE) 2>NUL & exit /B 0"
RUST_CLEAN  := cd server\rust_agent && cargo clean 2>NUL || exit /B 0
else
EXE         :=
RUN_CHUNKER := ./engines/c_chunker/test_chunker
RUN_RET     := ./engines/cpp_retriever/test_retriever
RUN_CHUNKER_I := ./engines/c_chunker/test_chunker_intense
RUN_RET_I     := ./engines/cpp_retriever/test_retriever_intense
RM_NATIVE   := rm -f engines/c_chunker/*.o engines/c_chunker/*.a engines/c_chunker/test_chunker engines/cpp_retriever/*.o engines/cpp_retriever/*.a engines/cpp_retriever/test_retriever
RM_INTENSE  := rm -f engines/c_chunker/test_chunker_intense engines/cpp_retriever/test_retriever_intense
RUST_CLEAN  := cd server/rust_agent && cargo clean 2>/dev/null || true
endif

.PHONY: all native test-native test-intense rust test-rust clean

all: native rust

native: engines/c_chunker/libaegis_chunker.a engines/cpp_retriever/libaegis_retriever.a

engines/c_chunker/libaegis_chunker.a: engines/c_chunker/src/aegis_chunker.c engines/c_chunker/include/aegis_chunker.h
	$(CC) $(CFLAGS) -c engines/c_chunker/src/aegis_chunker.c -o engines/c_chunker/aegis_chunker.o
	ar rcs $@ engines/c_chunker/aegis_chunker.o

engines/cpp_retriever/libaegis_retriever.a: engines/cpp_retriever/src/aegis_retriever.cpp engines/cpp_retriever/include/aegis_retriever.hpp engines/cpp_retriever/include/aegis_retriever_ffi.h
	$(CXX) $(CXXFLAGS) -c engines/cpp_retriever/src/aegis_retriever.cpp -o engines/cpp_retriever/aegis_retriever.o
	ar rcs $@ engines/cpp_retriever/aegis_retriever.o

test-native: native
	$(CC) $(CFLAGS) engines/c_chunker/tests/test_chunker.c engines/c_chunker/libaegis_chunker.a -o engines/c_chunker/test_chunker$(EXE)
	$(RUN_CHUNKER)
	$(CXX) $(CXXFLAGS) engines/cpp_retriever/tests/test_retriever.cpp engines/cpp_retriever/libaegis_retriever.a -pthread -o engines/cpp_retriever/test_retriever$(EXE)
	$(RUN_RET)

rust:
	cd server/rust_agent && cargo build --release

test-rust:
	cd server/rust_agent && cargo test

clean:
	$(RM_NATIVE)
	$(RUST_CLEAN)

test-intense:
	$(CC) -std=c17 -O2 -g -fsanitize=address,undefined -fno-omit-frame-pointer -Wall -Wextra -Werror -Iengines/c_chunker/include engines/c_chunker/src/aegis_chunker.c engines/c_chunker/tests/test_chunker_intense.c -o engines/c_chunker/test_chunker_intense$(EXE)
	$(RUN_CHUNKER_I)
	$(CXX) -std=c++20 -O2 -g -fsanitize=address,undefined -fno-omit-frame-pointer -Wall -Wextra -Werror -pthread -Iengines/cpp_retriever/include engines/cpp_retriever/src/aegis_retriever.cpp engines/cpp_retriever/tests/test_retriever_intense.cpp -o engines/cpp_retriever/test_retriever_intense$(EXE)
	$(RUN_RET_I)
	$(RM_INTENSE)
