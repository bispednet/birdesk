cmake_minimum_required(VERSION 3.14)
project(runner LANGUAGES CXX)

# Define the application target. To change its name, change BINARY_NAME in the
# top-level CMakeLists.txt, not the value here, or `flutter run` will no longer
# work.
#
# Any new source files that you add to the application should be added here.
add_executable(${BINARY_NAME} WIN32
  "flutter_window.cpp"
  "main.cpp"
  "utils.cpp"
  "win32_desktop.cpp"
  "win32_window.cpp"
  "${FLUTTER_MANAGED_DIR}/generated_plugin_registrant.cc"
  "Runner.rc"
  "runner.exe.manifest"
)

# Apply the standard set of build settings. This can be removed for applications
# that need different build settings.
apply_standard_settings(${BINARY_NAME})

# Use the suite release for Runner.rc. Standalone Flutter builds retain
# Flutter's defaults. These overrides are local to the Windows runner.
if(DEFINED ENV{BIRDESK_WINDOWS_VERSION})
  if(NOT "$ENV{BIRDESK_APP_VERSION}" MATCHES "^[0-9A-Za-z.+-]+$")
    message(FATAL_ERROR "Missing or invalid Birdesk suite version")
  endif()
  if(NOT "$ENV{BIRDESK_WINDOWS_VERSION}" MATCHES "^([0-9]+)[.]([0-9]+)[.]([0-9]+)[.]([0-9]+)$")
    message(FATAL_ERROR "Invalid Birdesk numeric Windows version")
  endif()
  set(FLUTTER_VERSION "$ENV{BIRDESK_APP_VERSION}")
  set(FLUTTER_VERSION_MAJOR "${CMAKE_MATCH_1}")
  set(FLUTTER_VERSION_MINOR "${CMAKE_MATCH_2}")
  set(FLUTTER_VERSION_PATCH "${CMAKE_MATCH_3}")
  set(FLUTTER_VERSION_BUILD "${CMAKE_MATCH_4}")
endif()
target_compile_definitions(${BINARY_NAME} PRIVATE "FLUTTER_VERSION=\"${FLUTTER_VERSION}\"")
target_compile_definitions(${BINARY_NAME} PRIVATE "FLUTTER_VERSION_MAJOR=${FLUTTER_VERSION_MAJOR}")
target_compile_definitions(${BINARY_NAME} PRIVATE "FLUTTER_VERSION_MINOR=${FLUTTER_VERSION_MINOR}")
target_compile_definitions(${BINARY_NAME} PRIVATE "FLUTTER_VERSION_PATCH=${FLUTTER_VERSION_PATCH}")
target_compile_definitions(${BINARY_NAME} PRIVATE "FLUTTER_VERSION_BUILD=${FLUTTER_VERSION_BUILD}")

# Disable Windows macros that collide with C++ standard library functions.
target_compile_definitions(${BINARY_NAME} PRIVATE "NOMINMAX")

# Add dependency libraries and include directories. Add any application-specific
# dependencies here.
target_link_libraries(${BINARY_NAME} PRIVATE flutter flutter_wrapper_app)
target_include_directories(${BINARY_NAME} PRIVATE "${CMAKE_SOURCE_DIR}")

# Run the Flutter tool portions of the build. This must not be removed.
add_dependencies(${BINARY_NAME} flutter_assemble)
