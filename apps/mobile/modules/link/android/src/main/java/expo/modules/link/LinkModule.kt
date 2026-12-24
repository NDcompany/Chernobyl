package expo.modules.link

import android.content.Context
import android.net.ConnectivityManager
import android.net.Network
import expo.modules.kotlin.exception.Exceptions
import expo.modules.kotlin.functions.Coroutine
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.io.File
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.withContext

/** Reaches the PC's onion address (services/link-rs). */
class LinkModule : Module() {
  /** The local port that leads to `address`; another `network` (0: none) ends what ran over the old one. */
  private external fun open(dir: String, address: String, network: Long): Int

  private val context: Context
    get() = appContext.reactContext ?: throw Exceptions.ReactContextLost()
  private val networks: ConnectivityManager
    get() = context.getSystemService(ConnectivityManager::class.java)
  private val watcher = object : ConnectivityManager.NetworkCallback() {
    override fun onAvailable(network: Network) = sendEvent("onNetwork")
  }

  override fun definition() = ModuleDefinition {
    Name("Link")

    /** The phone got a network, or moved to another one. */
    Events("onNetwork")
    OnStartObserving { networks.registerDefaultNetworkCallback(watcher) }
    OnStopObserving { networks.unregisterNetworkCallback(watcher) }

    AsyncFunction("open") Coroutine { address: String ->
      val network = networks.activeNetwork?.networkHandle ?: 0
      withContext(Dispatchers.IO) { open(File(context.filesDir, "link").path, address, network) }
    }
  }

  companion object {
    init {
      System.loadLibrary("chblink")
    }
  }
}
