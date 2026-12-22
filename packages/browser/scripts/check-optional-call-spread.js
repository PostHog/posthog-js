/* oxlint-disable no-console, typescript/no-require-imports -- This CommonJS CLI reports validation results. */
// Chrome 80 to 90 drop or misplace arguments that follow a spread in an optional chain, e.g. `a?.b(...c, d)`
// (https://crbug.com/v8/11558). They are inside our ES2020 syntax baseline, so no bundle may contain that pattern.
// The final files are checked because Terser also introduces `?.`.
const fs = require('fs')
const path = require('path')
const { parseSync, traverse } = require('@babel/core')

const findUnsafeOptionalCalls = (code) => {
    const found = []
    const ast = parseSync(code, { babelrc: false, configFile: false, sourceType: 'unambiguous' })
    traverse(ast, {
        OptionalCallExpression({ node }) {
            const spread = node.arguments.findIndex((argument) => argument.type === 'SpreadElement')
            if (spread !== -1 && spread !== node.arguments.length - 1) {
                found.push(code.slice(node.start, node.end).slice(0, 120))
            }
        },
    })
    return found
}

module.exports = { findUnsafeOptionalCalls }

if (require.main === module) {
    const dist = path.resolve(__dirname, '../dist')
    const files = fs.readdirSync(dist).filter((file) => /\.[cm]?js$/.test(file))
    const failures = files.flatMap((file) =>
        findUnsafeOptionalCalls(fs.readFileSync(path.join(dist, file), 'utf8')).map((call) => `${file}: ${call}`)
    )
    if (!files.length || failures.length) {
        console.error(
            failures.length
                ? `Chrome 80 to 90 misread arguments after a spread in an optional call. Move the spread last or use an explicit null check:\n${failures.join('\n')}`
                : `No bundles found in ${dist}`
        )
        process.exit(1)
    }
    console.log(`OK: ${files.length} bundles have no optional call with arguments after a spread`)
}
