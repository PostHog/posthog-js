import fs from 'node:fs/promises'
import path from 'node:path'

const SOURCE_MAPPING_URL_COMMENT = /^[ \t]*\/\/# sourceMappingURL=([^\r\n]*)[ \t]*$/gm

// Turbopack's `productionBrowserSourceMaps` always appends a `//# sourceMappingURL=`
// comment and has no "hidden" mode like the webpack (`append: false`) and rollup
// (`sourcemap: 'hidden'`) plugins. Once the CLI has uploaded and deleted the browser
// maps, the comment is left pointing at a missing file, so we strip it here.
export async function stripDanglingSourceMapComments(distDir: string): Promise<void> {
  let jsFiles: string[]
  try {
    jsFiles = await listFiles(path.join(distDir, 'static'), /\.[mc]?js$/)
  } catch {
    return
  }
  for (const file of jsFiles) {
    try {
      await stripDanglingComment(file)
    } catch {
      // Best-effort: the maps are already uploaded and deleted, so one unreadable
      // chunk must not abort the rest or fail an otherwise successful build.
    }
  }
}

export async function deleteSourceMapFiles(distDir: string): Promise<void> {
  let sourceMaps: string[]
  try {
    sourceMaps = await listFiles(distDir, /\.map$/)
  } catch {
    return
  }
  await Promise.all(sourceMaps.map((file) => fs.rm(file, { force: true })))
}

// Unlike deleteSourceMapFiles, any error other than a missing distDir is thrown, so callers can stop
// the build instead of shipping maps that were never uploaded.
export async function deleteSourceMapFilesOrThrow(distDir: string): Promise<void> {
  let sourceMaps: string[]
  try {
    sourceMaps = await listFiles(distDir, /\.map$/)
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return
    throw error
  }
  await Promise.all(sourceMaps.map((file) => fs.rm(file, { force: true })))
}

async function listFiles(dir: string, pattern: RegExp): Promise<string[]> {
  const files: string[] = []
  for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      files.push(...(await listFiles(fullPath, pattern)))
    } else if (entry.isFile() && pattern.test(fullPath)) {
      files.push(fullPath)
    }
  }
  return files
}

async function stripDanglingComment(file: string): Promise<void> {
  const content = await fs.readFile(file, 'utf8')
  const match = [...content.matchAll(SOURCE_MAPPING_URL_COMMENT)].pop()
  if (!match) {
    return
  }
  const url = (match[1] ?? '').trim()
  if (
    url === '' ||
    url.startsWith('data:') ||
    url.startsWith('http://') ||
    url.startsWith('https://') ||
    url.startsWith('//') ||
    (await exists(path.resolve(path.dirname(file), url)))
  ) {
    return
  }
  let lineEnd = match.index + match[0].length
  if (content[lineEnd] === '\r') {
    lineEnd += 1
  }
  if (content[lineEnd] === '\n') {
    lineEnd += 1
  }
  await fs.writeFile(file, content.slice(0, match.index) + content.slice(lineEnd), 'utf8')
}

async function exists(filePath: string): Promise<boolean> {
  try {
    await fs.access(filePath)
    return true
  } catch {
    return false
  }
}
