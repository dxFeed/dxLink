import { describe, expect, it } from '@effect/vitest'

import { DomChannel } from './channel'
import { domChannelPlugin } from './plugin'
import { DomRequest } from './request'

describe('plugin', () => {
  it('registers as the DOM service', () => {
    expect(domChannelPlugin.kind).toBe('dom')
    expect(domChannelPlugin.label).toBe('DOM')
    expect(domChannelPlugin.dialogTitle).toBe('New DOM channel')
    expect(domChannelPlugin.dialogWidth).toBe('Narrow')
  })

  it('draws its request form and its channel card with its own components', () => {
    expect(domChannelPlugin.Request).toBe(DomRequest)
    expect(domChannelPlugin.Channel).toBe(DomChannel)
  })
})
