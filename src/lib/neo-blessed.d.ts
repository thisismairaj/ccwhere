// neo-blessed ships no types of its own, and there's no @types package for
// it specifically (only for the original "blessed", a different package
// name on npm). It's API-compatible with blessed though, so re-export that
// package's types under this module name rather than typing everything by
// hand or widening to `any` throughout tui.ts.
declare module 'neo-blessed' {
  import blessed = require('blessed')
  export = blessed
}
