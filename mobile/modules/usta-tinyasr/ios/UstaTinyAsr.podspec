require 'json'

package = JSON.parse(File.read(File.join(__dir__, '..', 'package.json')))

Pod::Spec.new do |s|
  s.name           = 'UstaTinyAsr'
  s.version        = package['version']
  s.summary        = 'On-device Uzbek ASR (TinyASR C99) for Ustaxona'
  s.description    = 'Wraps the pure-C99 TinyASR engine behind the usta_* C ABI; emits text only, audio stays native.'
  s.license        = 'MIT'
  s.author         = 'Ustaxona'
  s.homepage       = 'https://github.com/ahmadjon09/USTA'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { :git => 'https://github.com/ahmadjon09/USTA.git' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  # When the C99 engine sources are fetched into ../android/src/main/cpp/tinyasr
  # (scripts/fetch-asr-assets.sh), add them + engine_adapter.c here as vendored
  # sources; the Swift capture layer then drives the same usta_* ABI as Android.
  s.source_files = '**/*.{h,m,mm,swift}'
end
