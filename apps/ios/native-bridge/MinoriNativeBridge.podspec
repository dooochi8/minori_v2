Pod::Spec.new do |s|
  s.name = 'MinoriNativeBridge'
  s.version = '0.0.0'
  s.summary = 'minori の iOS アプリが API を呼ぶ Native HTTP Bridge（ADR-050）'
  s.license = { :type => 'UNLICENSED' }
  s.homepage = 'https://github.com/dooochi8/minori_v2'
  s.author = 'minori'
  s.source = { :path => '.' }
  s.source_files = 'Sources/MinoriNativeBridgeCore/**/*.swift', 'Sources/MinoriNativeBridgePlugin/**/*.swift'
  s.ios.deployment_target = '15.0'
  s.swift_version = '5.9'
  s.frameworks = 'Security'
  s.dependency 'Capacitor'
end
