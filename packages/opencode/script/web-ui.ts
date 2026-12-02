import path from "path"

export async function generateEmbeddedWebUIBundle(dir: string, appDir: string) {
  const dist = path.join(appDir, "dist")
  const index = await Bun.file(path.join(dist, "index.html"))
    .text()
    .catch(() => "")
  if (!index) throw new Error(`Web UI build missing or empty: ${path.join(dist, "index.html")}`)

  const files = (await Array.fromAsync(new Bun.Glob("**/*").scan({ cwd: dist })))
    .map((file) => file.replaceAll("\\", "/"))
    .filter((file) => !file.endsWith(".map"))
    .sort()
  const imports = files.map((file, i) => {
    const spec = path.relative(dir, path.join(dist, file)).replaceAll("\\", "/")
    return `import file_${i} from ${JSON.stringify(spec.startsWith(".") ? spec : `./${spec}`)} with { type: "file" };`
  })
  const entries = files.map((file, i) => `  ${JSON.stringify(file)}: file_${i},`)
  return [
    `// Import all files as file_$i with type: "file"`,
    ...imports,
    `// Export with original mappings`,
    `export default {`,
    ...entries,
    `}`,
  ].join("\n")
}
