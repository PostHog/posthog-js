---
'@posthog/react-native-plugin': patch
---

On Android, mask more text inputs in session replay when `maskAllTextInputs` is `false`: inputs with the `email-address` or `phone-pad` `keyboardType`, and inputs whose `autoComplete` marks a username, password, card detail, one-time code, name, address, email, phone number, birth date or gender. Inputs with `ph-no-mask` in their `accessibilityLabel` stay visible
