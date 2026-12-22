// ES2020 syntax: Chrome 80, Edge 80, Firefox 74, Safari 13.1, iOS 13.4, Opera 67.
// Don't list Chrome, Edge or Opera versions. Up to 90, V8 misreads arguments after a spread in an optional
// call (`a?.b(...c, d)`), so naming them makes Oxc lower every `?.` and lose most of the size benefit.
// scripts/check-optional-call-spread.js fails the build if a bundle contains that pattern.
export const modernTransformOptions = {
    target: ['es2020', 'firefox74', 'ios13.4', 'safari13.1'],
    assumptions: { setPublicClassFields: true },
}

// The loaders define `window.posthog`. Browsers that can't parse the ES2020 core must still parse them,
// otherwise the customer's own `posthog.capture()` calls throw.
export const loaderTransformOptions = {
    target: ['es2015', 'chrome63', 'firefox60', 'ios10.3', 'opera51', 'safari12.1'],
    assumptions: { noDocumentAll: true, setPublicClassFields: true },
}
