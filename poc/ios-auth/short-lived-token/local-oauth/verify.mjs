import { spawn } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('../../../../', import.meta.url))
const output = new URL(`./evidence/verify-${new Date().toISOString().replaceAll(/[:.]/g, '-')}/`, import.meta.url)
await mkdir(output, { recursive: false })
const checks = [
  { name: 'dedicated', command: process.execPath, args: ['run.mjs'], cwd: fileURLToPath(new URL('.', import.meta.url)) },
  { name: 'policy-oracle', command: process.execPath, args: ['--test', 'poc/ios-auth/short-lived-token/policy.test.mjs'], cwd: root },
  { name: 'observation-guards', command: process.execPath, args: ['--test', 'observations.test.mjs'], cwd: fileURLToPath(new URL('.', import.meta.url)) },
  { name: 'root-verify', command: 'pnpm', args: ['verify'], cwd: root },
]
const results = await Promise.allSettled(checks.map(check => new Promise((resolve, reject) => {
  const child = spawn(check.command, check.args, { cwd: check.cwd, env: process.env })
  const chunks = []
  child.stdout.on('data', chunk => chunks.push(chunk))
  child.stderr.on('data', chunk => chunks.push(chunk))
  child.once('error', reject)
  child.once('close', async (code, signal) => {
    try {
      await writeFile(new URL(`${check.name}.log`, output), Buffer.concat(chunks), { flag: 'wx' })
      resolve({ name: check.name, code, signal })
    } catch (error) { reject(error) }
  })
})))
for (const [index, result] of results.entries()) {
  console.log(JSON.stringify(result.status === 'fulfilled' ? result.value : { name: checks[index].name, error: result.reason.name }))
  if (result.status === 'rejected' || result.value.code !== 0) process.exitCode = 1
}
await writeFile(new URL('results.json', output), JSON.stringify(results.map((result, index) => result.status === 'fulfilled' ? result.value : { name: checks[index].name, error: result.reason.name }), null, 2) + '\n', { flag: 'wx' })
console.log(fileURLToPath(output))
