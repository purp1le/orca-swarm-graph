// Shell marks for agents: our own simple shapes, one size (24×24) and one colour (currentColor), readable in both themes.
// They are not the vendors' logos: Claude — a “C” in a rounded square, Codex — a prompt in a hexagon,
// Antigravity — an arch. Any other shell — a circle with the first letter of its name.
// Product names belong to their owners (see README).
const stroke = (inner: string) => `<g fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${inner}</g>`

export const SHELL_MARKS: Record<string, string> = {
  claude: stroke('<rect x="3" y="3" width="18" height="18" rx="5"/><path d="M15.4 9.3a3.9 3.9 0 1 0 0 5.4"/>'),
  codex: stroke('<path d="M12 2.8 20 7.4v9.2L12 21.2 4 16.6V7.4z"/><path d="M8.7 9.7 11 12l-2.3 2.3M12.8 14.5h2.8"/>'),
  antigravity: '<path fill="currentColor" d="M12 3.2c-3.1 0-5.4 4.4-7.9 13.1-.5 1.6.9 2.8 2.2 1.8 2.1-1.7 3.2-5.6 5.7-5.6s3.6 3.9 5.7 5.6c1.3 1 2.7-.2 2.2-1.8C17.4 7.6 15.1 3.2 12 3.2z"/>'
}

/** SVG mark of a shell; the name goes to the tooltip and to screen readers. */
export function shellIcon(shell: string, label: string, esc: (s: string) => string): string {
  const mark = SHELL_MARKS[shell]
  const name = esc(label || shell)
  if (mark) return `<svg class="sicon" viewBox="0 0 24 24" role="img" aria-label="${name}"><title>${name}</title>${mark}</svg>`
  const letter = esc((label || shell || '?').trim().charAt(0).toUpperCase() || '?')
  return `<svg class="sicon" viewBox="0 0 24 24" role="img" aria-label="${name}"><title>${name}</title><circle cx="12" cy="12" r="10" fill="none" stroke="currentColor" stroke-width="2"/><text x="12" y="16.2" text-anchor="middle" font-size="11.5" font-weight="700" fill="currentColor" font-family="system-ui, sans-serif">${letter}</text></svg>`
}
