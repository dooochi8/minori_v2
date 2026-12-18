import Capacitor
import UIKit

open class MinoriBridgeViewController: CAPBridgeViewController {
  open override func capacitorDidLoad() {
    super.capacitorDidLoad()
    bridge?.registerPluginInstance(MinoriNativeHttpPlugin())
  }
}
