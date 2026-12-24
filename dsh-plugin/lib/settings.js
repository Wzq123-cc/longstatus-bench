import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const DEFAULT_SETTINGS = Object.freeze({
  requireTodoBeforeTools: false,
})

export class SettingsStore {
  constructor(options = {}) {
    this.filePath =
      options.filePath ||
      process.env.DSH_LONGSTATUS_SETTINGS_PATH ||
      path.join(os.homedir(), '.dsh', 'longstatus', 'settings.json')
    this.value = { ...DEFAULT_SETTINGS }
    this.load()
  }

  load() {
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, 'utf8'))
      if (parsed && typeof parsed.requireTodoBeforeTools === 'boolean') {
        this.value.requireTodoBeforeTools = parsed.requireTodoBeforeTools
      }
    } catch {}
    return this.get()
  }

  get() {
    return { requireTodoBeforeTools: this.value.requireTodoBeforeTools }
  }

  update(patch) {
    if (patch && typeof patch.requireTodoBeforeTools === 'boolean') {
      this.value.requireTodoBeforeTools = patch.requireTodoBeforeTools
      this.save()
    }
    return this.get()
  }

  save() {
    try {
      mkdirSync(path.dirname(this.filePath), { recursive: true })
      writeFileSync(this.filePath, `${JSON.stringify(this.get(), null, 2)}\n`, 'utf8')
      return true
    } catch (err) {
      console.error('[longstatus-monitor] settings save failed:', err)
      return false
    }
  }
}
