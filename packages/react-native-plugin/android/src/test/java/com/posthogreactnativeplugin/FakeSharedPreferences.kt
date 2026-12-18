package com.posthogreactnativeplugin

import android.content.SharedPreferences

/** An in-memory [SharedPreferences], since the JVM test's Android stubs store nothing. */
internal class FakeSharedPreferences : SharedPreferences {
  val values = mutableMapOf<String, Any?>()

  override fun getAll(): MutableMap<String, *> = values

  override fun getString(
    key: String,
    defValue: String?,
  ) = values[key] as? String ?: defValue

  override fun getStringSet(
    key: String,
    defValues: MutableSet<String>?,
  ) = defValues

  override fun getInt(
    key: String,
    defValue: Int,
  ) = values[key] as? Int ?: defValue

  override fun getLong(
    key: String,
    defValue: Long,
  ) = values[key] as? Long ?: defValue

  override fun getFloat(
    key: String,
    defValue: Float,
  ) = values[key] as? Float ?: defValue

  override fun getBoolean(
    key: String,
    defValue: Boolean,
  ) = values[key] as? Boolean ?: defValue

  override fun contains(key: String) = values.containsKey(key)

  override fun edit(): SharedPreferences.Editor = Editor()

  override fun registerOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit

  override fun unregisterOnSharedPreferenceChangeListener(listener: SharedPreferences.OnSharedPreferenceChangeListener) = Unit

  private inner class Editor : SharedPreferences.Editor {
    private val pending = mutableMapOf<String, Any?>()

    override fun putString(
      key: String,
      value: String?,
    ) = apply { pending[key] = value }

    override fun putStringSet(
      key: String,
      values: MutableSet<String>?,
    ) = apply { pending[key] = values }

    override fun putInt(
      key: String,
      value: Int,
    ) = apply { pending[key] = value }

    override fun putLong(
      key: String,
      value: Long,
    ) = apply { pending[key] = value }

    override fun putFloat(
      key: String,
      value: Float,
    ) = apply { pending[key] = value }

    override fun putBoolean(
      key: String,
      value: Boolean,
    ) = apply { pending[key] = value }

    override fun remove(key: String) = apply { pending[key] = null }

    override fun clear() = apply { values.clear() }

    override fun commit(): Boolean {
      apply()
      return true
    }

    override fun apply() {
      values.putAll(pending)
    }
  }
}
