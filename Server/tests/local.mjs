// IPC is available only to the local test runner that launched this process.
const { stop } = await import('../dist/local.mjs')
process.once('message', async (message) => {
  if (message === 'stop') {
    await stop()
    process.exit(0)
  }
})
process.send('ready')
