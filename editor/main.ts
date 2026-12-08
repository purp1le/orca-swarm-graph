// Swarm Graph canvas entry: ask the worker for the interface language first, then build the page.
import { setLang } from '../src/i18n'
import { startApp } from './app'

orca.plugin
  .request('swarm.locale', {})
  .then((o) => setLang(o.lang))
  .catch(() => undefined)
  .finally(startApp)
