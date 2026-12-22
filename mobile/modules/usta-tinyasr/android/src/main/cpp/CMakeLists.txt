cmake_minimum_required(VERSION 3.22.1)
project(usta_tinyasr)

set(CMAKE_CXX_STANDARD 17)
set(CMAKE_C_STANDARD 99)

# The real engine (pure C99 port of TinyASR for Uzbek Latin) is fetched into
# ./tinyasr by scripts/fetch-asr-assets.sh in CI. When present we compile it
# plus engine_adapter.c (the usta_* C ABI implementation); otherwise the
# shim keeps the build green and the app falls back to Vosk at runtime.
if(EXISTS ${CMAKE_CURRENT_SOURCE_DIR}/tinyasr/tinyasr.c AND EXISTS ${CMAKE_CURRENT_SOURCE_DIR}/engine_adapter.c)
  add_library(usta_tinyasr SHARED
    usta_tinyasr_jni.cpp
    engine_adapter.c
    tinyasr/tinyasr.c)
  target_include_directories(usta_tinyasr PRIVATE tinyasr)
  message(STATUS "USTA TinyASR: building real C99 engine")
else()
  add_library(usta_tinyasr SHARED
    usta_tinyasr_jni.cpp
    tinyasr_shim.c)
  message(WARNING "USTA TinyASR: engine sources not found, building shim (Vosk fallback active)")
endif()

target_link_libraries(usta_tinyasr android log)
