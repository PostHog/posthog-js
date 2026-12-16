---
'posthog-js': minor
'@posthog/types': patch
---

Remove product tours. `posthog.productTours`, its types, the `disable_product_tours` option and the `posthog-js/dist/product-tours`, `posthog-js/dist/product-tours-preview` and `posthog-js/dist/element-inference` imports remain as deprecated no-ops so existing code keeps working.
