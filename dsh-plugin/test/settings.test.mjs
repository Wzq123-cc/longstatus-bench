import test from 'node:test'
import assert from 'node:assert/strict'
import os from 'node:os'
import path from 'node:path'
import { promises as fsp } from 'node:fs'

import { SettingsStore } from '../lib/settings.js'

test('SettingsStore defaults to off and persists a toggle', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'longstatus-settings-'))
  const filePath = path.join(dir, 'settings.json')
  try {
    const first = new SettingsStore({ filePath })
    assert.deepEqual(first.get(), { requireTodoBeforeTools: false })
    assert.deepEqual(first.update({ requireTodoBeforeTools: true }), { requireTodoBeforeTools: true })
    const second = new SettingsStore({ filePath })
    assert.deepEqual(second.get(), { requireTodoBeforeTools: true })
    assert.deepEqual(second.update({ requireTodoBeforeTools: false }), { requireTodoBeforeTools: false })
    const third = new SettingsStore({ filePath })
    assert.deepEqual(third.get(), { requireTodoBeforeTools: false })
  } finally {
    await fsp.rm(dir, { recursive: true, force: true })
  }
})
