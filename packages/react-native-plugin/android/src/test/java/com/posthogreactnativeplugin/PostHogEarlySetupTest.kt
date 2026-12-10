package com.posthogreactnativeplugin

import org.junit.Assert.assertEquals
import org.junit.Test

class PostHogEarlySetupTest {
  @Test
  fun `the opt-out JS mirrored applies`() {
    assertEquals(true, earlyOptOut(mirroredOptOut = true))
    assertEquals(false, earlyOptOut(mirroredOptOut = false))
  }

  @Test
  fun `a missing mirror is opted out`() {
    assertEquals(true, earlyOptOut(mirroredOptOut = null))
  }
}
