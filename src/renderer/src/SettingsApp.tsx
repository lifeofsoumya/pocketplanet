import { useEffect, useState } from 'react'
import { AppSettings, DEFAULT_SETTINGS, KnownApp, NotificationStatus, SystemStatus } from '../../shared/types'

function Toggle({ checked, onChange }: { checked: boolean; onChange: (value: boolean) => void }): JSX.Element {
  return (
    <button
      onClick={() => onChange(!checked)}
      style={{
        width: 34,
        height: 20,
        borderRadius: 10,
        background: checked ? '#32d74b' : 'rgba(120,120,128,0.32)',
        position: 'relative',
        flexShrink: 0,
        transition: 'background 0.15s'
      }}
    >
      <span
        style={{
          position: 'absolute',
          top: 2,
          left: checked ? 16 : 2,
          width: 16,
          height: 16,
          borderRadius: '50%',
          background: '#fff',
          boxShadow: '0 1px 3px rgba(0,0,0,0.3)',
          transition: 'left 0.15s'
        }}
      />
    </button>
  )
}

function Row({
  label,
  checked,
  onChange
}: {
  label: string
  checked: boolean
  onChange: (value: boolean) => void
}): JSX.Element {
  return (
    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px' }}>
      <span style={{ fontSize: 13 }}>{label}</span>
      <Toggle checked={checked} onChange={onChange} />
    </div>
  )
}

function SmallButton({ children, onClick }: { children: string; onClick: () => void }): JSX.Element {
  return (
    <button
      onClick={onClick}
      style={{
        fontSize: 12,
        padding: '3px 10px',
        borderRadius: 6,
        background: 'rgba(255,255,255,0.12)',
        color: 'rgba(255,255,255,0.9)',
        flexShrink: 0
      }}
    >
      {children}
    </button>
  )
}

function Hint({ children }: { children: React.ReactNode }): JSX.Element {
  return <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', padding: '6px 4px 0' }}>{children}</div>
}

const card = { background: 'rgba(255,255,255,0.06)', borderRadius: 10 }

function Divider(): JSX.Element {
  return <div style={{ height: 1, background: 'rgba(255,255,255,0.08)', marginLeft: 12 }} />
}

function SectionLabel({ children }: { children: string }): JSX.Element {
  return (
    <div
      style={{
        fontSize: 11,
        fontWeight: 600,
        color: 'rgba(255,255,255,0.4)',
        textTransform: 'uppercase',
        letterSpacing: 0.4,
        padding: '0 4px',
        marginBottom: 6
      }}
    >
      {children}
    </div>
  )
}

export default function SettingsApp(): JSX.Element {
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS)

  useEffect(() => {
    window.api.settings.get().then(setSettings)
    return window.api.settings.onChanged(setSettings)
  }, [])

  const update = (patch: Partial<AppSettings>): void => {
    setSettings((s) => ({ ...s, ...patch }))
    window.api.settings.set(patch)
  }

  // Full Disk Access can be granted while this window is open, so keep
  // checking rather than asking the user to reopen it.
  const [status, setStatus] = useState<NotificationStatus | null>(null)
  const [hookError, setHookError] = useState<string | null>(null)
  useEffect(() => {
    const refresh = (): void => {
      window.api.notifications.status().then(setStatus)
    }
    refresh()
    const timer = setInterval(refresh, 3000)
    return () => clearInterval(timer)
  }, [])

  // Accessibility and calendar access are also granted outside this window.
  const [system, setSystem] = useState<SystemStatus | null>(null)
  useEffect(() => {
    const refresh = (): void => {
      window.api.system.status().then(setSystem)
    }
    refresh()
    const timer = setInterval(refresh, 3000)
    return () => clearInterval(timer)
  }, [])

  const setHudEnabled = (on: boolean): void => {
    update({ hudEnabled: on })
    if (on && system && !system.accessibility) window.api.system.requestAccessibility()
  }

  const setCalendarEnabled = (on: boolean): void => {
    update({ calendarEnabled: on })
    if (on && system?.calendar === 'notDetermined') {
      window.api.calendar.requestAccess()
    }
  }

  const PreviewRow = ({ items }: { items: [string, Parameters<typeof window.api.activity.preview>[0]][] }): JSX.Element => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '9px 12px', flexWrap: 'wrap' }}>
      <span style={{ fontSize: 13, flex: 1 }}>Preview</span>
      {items.map(([label, kind]) => (
        <SmallButton key={kind} onClick={() => window.api.activity.preview(kind)}>
          {label}
        </SmallButton>
      ))}
    </div>
  )

  const [apps, setApps] = useState<KnownApp[]>([])
  useEffect(() => {
    window.api.notifications.knownApps().then(setApps)
  }, [status?.access])

  const toggleApp = (bundleId: string, on: boolean): void => {
    const current = settings.notificationApps.filter((id) => id !== bundleId)
    update({ notificationApps: on ? [...current, bundleId] : current })
  }

  const setHooks = (agent: 'claude' | 'codex', installed: boolean): void => {
    setHookError(null)
    window.api.notifications
      .setAgentHooks(agent, installed)
      .then(setStatus)
      .catch((e) => setHookError(String(e)))
  }

  const agentRows = (
    label: string,
    enabled: boolean,
    onToggle: (v: boolean) => void,
    installed: boolean | undefined,
    agent: 'claude' | 'codex',
    preview: 'claude-code' | 'codex'
  ): JSX.Element => (
    <>
      <Row label={label} checked={enabled} onChange={onToggle} />
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '0 12px 9px' }}>
        <span style={{ fontSize: 12, flex: 1, color: 'rgba(255,255,255,0.55)' }}>
          Hooks {installed ? <span style={{ color: '#30d158' }}>installed</span> : 'not installed'}
        </span>
        <SmallButton onClick={() => setHooks(agent, !installed)}>{installed ? 'Remove' : 'Install'}</SmallButton>
        <SmallButton onClick={() => window.api.notifications.preview(preview)}>Preview</SmallButton>
      </div>
    </>
  )

  return (
    <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
      {/* Reserved strip under the overlay title bar so the window stays
          draggable by its top edge, like any native Mac window. */}
      <div data-tauri-drag-region style={{ height: 30 }} />
      <div style={{ textAlign: 'center', fontSize: 13, fontWeight: 600, marginTop: -6, marginBottom: 14 }}>
        Settings
      </div>

      <div style={{ padding: '0 16px 16px', flex: 1, overflowY: 'auto' }}>
        <SectionLabel>Tabs</SectionLabel>
        <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 10, marginBottom: 18 }}>
          <Row label="Shelf" checked={settings.showShelfTab} onChange={(v) => update({ showShelfTab: v })} />
          <Divider />
          <Row label="Notes" checked={settings.showNotesTab} onChange={(v) => update({ showNotesTab: v })} />
          <Divider />
          <Row label="Timer" checked={settings.showTimerTab} onChange={(v) => update({ showTimerTab: v })} />
          <Divider />
          <Row
            label="Mirror (Camera)"
            checked={settings.showMirrorTab}
            onChange={(v) => update({ showMirrorTab: v })}
          />
        </div>

        <SectionLabel>Live activities</SectionLabel>
        <div style={{ ...card, marginBottom: 6 }}>
          <Row label="Volume & brightness" checked={settings.hudEnabled} onChange={setHudEnabled} />
          {settings.hudEnabled && system && !system.accessibility && (
            <>
              <Divider />
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px' }}>
                <span style={{ fontSize: 12, color: '#ff9f0a', flex: 1 }}>Needs Accessibility to replace the Mac's popup</span>
                <SmallButton onClick={() => window.api.system.requestAccessibility()}>Open Settings</SmallButton>
              </div>
            </>
          )}
          {system?.hasBattery && (
            <>
              <Divider />
              <Row
                label="Charging & low battery"
                checked={settings.powerActivity}
                onChange={(v) => update({ powerActivity: v })}
              />
            </>
          )}
          <Divider />
          <Row
            label="Bluetooth devices & headphones"
            checked={settings.deviceActivity}
            onChange={(v) => update({ deviceActivity: v })}
          />
          <Divider />
          <PreviewRow
            items={[
              ['Volume', 'volume'],
              ['Charging', 'charging'],
              ['AirPods', 'airpods'],
              ['Mouse', 'mouse']
            ]}
          />
        </div>
        <Hint>
          Volume & brightness catches the media keys so the level shows in the notch instead of the Mac's own popup.
          Shift-Option still moves in quarter steps. Turning on device activity asks for Bluetooth access once.
        </Hint>
        <div style={{ height: 18 }} />

        <SectionLabel>Calendar</SectionLabel>
        <div style={{ ...card, marginBottom: 6 }}>
          <Row label="Calendar tab & next meeting" checked={settings.calendarEnabled} onChange={setCalendarEnabled} />
          {settings.calendarEnabled && system && system.calendar !== 'granted' && (
            <>
              <Divider />
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px' }}>
                <span style={{ fontSize: 12, color: '#ff9f0a', flex: 1 }}>
                  {system.calendar === 'notDetermined' ? 'Needs calendar access' : 'Calendar access is off'}
                </span>
                <SmallButton
                  onClick={() =>
                    system.calendar === 'notDetermined'
                      ? window.api.calendar.requestAccess()
                      : window.api.calendar.openSettings()
                  }
                >
                  {system.calendar === 'notDetermined' ? 'Allow' : 'Open Settings'}
                </SmallButton>
              </div>
            </>
          )}
          {settings.calendarEnabled && (
            <>
              <Divider />
              <Row
                label="Remind me 5 minutes before"
                checked={settings.meetingReminders}
                onChange={(v) => update({ meetingReminders: v })}
              />
            </>
          )}
          <Divider />
          <PreviewRow items={[['Meeting', 'meeting']]} />
        </div>
        <Hint>
          Reads the calendars added to the Calendar app (iCloud, Google, Exchange…). Zoom, Meet, Teams, Webex and
          Slack links get a Join button.
        </Hint>
        <div style={{ height: 18 }} />

        <SectionLabel>Notifications</SectionLabel>
        <div style={{ ...card, marginBottom: 6 }}>
          <Row
            label="Show in the notch"
            checked={settings.notificationsEnabled}
            onChange={(v) => update({ notificationsEnabled: v })}
          />
          {status?.access === 'denied' && (
            <>
              <Divider />
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 12px' }}>
                <span style={{ fontSize: 12, color: '#ff9f0a', flex: 1 }}>Needs Full Disk Access to read them</span>
                <SmallButton onClick={() => window.api.notifications.openAccessSettings()}>Open Settings</SmallButton>
              </div>
            </>
          )}
          <Divider />
          <Row
            label="Hide codes & bank, order messages"
            checked={settings.hideSensitiveNotifications}
            onChange={(v) => update({ hideSensitiveNotifications: v })}
          />
          <Divider />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '9px 12px' }}>
            <span style={{ fontSize: 13 }}>Preview</span>
            <SmallButton onClick={() => window.api.notifications.preview('app')}>Show sample</SmallButton>
          </div>
        </div>
        <Hint>
          Arrives about 5 seconds after the Mac gets it. To see an app only here, set its alert style to None
          in System Settings → Notifications and keep "Show in Notification Center" on.
        </Hint>

        {settings.notificationsEnabled && apps.length > 0 && (
          <div style={{ ...card, marginTop: 10, marginBottom: 18, maxHeight: 220, overflowY: 'auto' }}>
            {apps.map((app, i) => (
              <div key={app.bundleId}>
                {i > 0 && <Divider />}
                <div style={{ display: 'flex', alignItems: 'center', gap: 9, padding: '6px 12px' }}>
                  {app.iconDataUrl ? (
                    <img src={app.iconDataUrl} alt="" width={20} height={20} />
                  ) : (
                    <span style={{ width: 20, height: 20 }} />
                  )}
                  <span style={{ fontSize: 13, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                    {app.name}
                  </span>
                  <Toggle
                    checked={settings.notificationApps.includes(app.bundleId)}
                    onChange={(v) => toggleApp(app.bundleId, v)}
                  />
                </div>
              </div>
            ))}
          </div>
        )}
        {!(settings.notificationsEnabled && apps.length > 0) && <div style={{ height: 18 }} />}

        <SectionLabel>Coding agents</SectionLabel>
        <div style={card}>
          {agentRows(
            'Claude Code',
            settings.claudeCodeEnabled,
            (v) => update({ claudeCodeEnabled: v }),
            status?.hooksInstalled,
            'claude',
            'claude-code'
          )}
          {status?.codexAvailable && (
            <>
              <Divider />
              {agentRows(
                'Codex',
                settings.codexEnabled,
                (v) => update({ codexEnabled: v }),
                status?.codexHooksInstalled,
                'codex',
                'codex'
              )}
            </>
          )}
        </div>
        <Hint>
          {hookError ?? (
            <>
              Shows a card when an agent finishes or needs you. Install adds hooks to ~/.claude/settings.json and
              ~/.codex/hooks.json (a backup is kept next to each). They only write a small file for PocketPlanet and
              never slow the agent down. Codex asks you to trust a new hook once before it runs.
            </>
          )}
        </Hint>
        <div style={{ height: 18 }} />

        <SectionLabel>Music Tab</SectionLabel>
        <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 10, marginBottom: 18 }}>
          <Row
            label="Show app shortcuts"
            checked={settings.showAppShortcuts}
            onChange={(v) => update({ showAppShortcuts: v })}
          />
        </div>

        <SectionLabel>Performance</SectionLabel>
        <div style={{ background: 'rgba(255,255,255,0.06)', borderRadius: 10 }}>
          <Row label="Smooth open" checked={settings.smoothOpen} onChange={(v) => update({ smoothOpen: v })} />
        </div>
        <div style={{ fontSize: 11, color: 'rgba(255,255,255,0.4)', padding: '6px 4px 0' }}>
          Keeps the notch responsive on the very first hover after the Mac has
          sat idle a while, at the cost of a small, constant amount of CPU.
          Turn off to let macOS nap the app between uses.
        </div>
      </div>
    </div>
  )
}
