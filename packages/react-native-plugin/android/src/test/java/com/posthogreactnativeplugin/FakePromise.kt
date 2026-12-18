package com.posthogreactnativeplugin

import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.WritableMap

internal class FakePromise : Promise {
  var resolved = false
  var value: Any? = null
  var rejectedCode: String? = null

  override fun resolve(value: Any?) {
    resolved = true
    this.value = value
  }

  private fun rejected(code: String?) {
    rejectedCode = code ?: ""
  }

  override fun reject(
    code: String,
    message: String?,
  ) = rejected(code)

  override fun reject(
    code: String,
    throwable: Throwable?,
  ) = rejected(code)

  override fun reject(
    code: String,
    message: String?,
    throwable: Throwable?,
  ) = rejected(code)

  override fun reject(throwable: Throwable) = rejected(null)

  override fun reject(
    throwable: Throwable,
    userInfo: WritableMap,
  ) = rejected(null)

  override fun reject(
    code: String,
    userInfo: WritableMap,
  ) = rejected(code)

  override fun reject(
    code: String,
    throwable: Throwable?,
    userInfo: WritableMap,
  ) = rejected(code)

  override fun reject(
    code: String,
    message: String?,
    userInfo: WritableMap,
  ) = rejected(code)

  override fun reject(
    code: String?,
    message: String?,
    throwable: Throwable?,
    userInfo: WritableMap?,
  ) = rejected(code)

  override fun reject(message: String) = rejected(null)
}
