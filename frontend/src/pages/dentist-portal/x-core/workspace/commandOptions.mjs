import { COMMANDS, isAvailable } from './toolRegistry.mjs';
import { VARIANTS } from './state/measurements.mjs';
import { t } from './strings.id.mjs';

// One entry per selectable variant. Permissions and key handling stay with the parent.
const options = COMMANDS.flatMap((command) => {
  const variants = VARIANTS[command.id];
  const entries = variants ? Object.entries(variants) : [[undefined, command.id]];
  return entries.map(([variant, id], index) => {
    const name = t.commands[id]?.[0] ?? t.kinds[id];
    const hint = t.commands[id]?.[1] ?? t.bar.variantHints[variant];
    const keys = command.key && Array(index + 1).fill(command.key).join(' ');
    const terms = [name, t.aliases[id], hint].filter(Boolean).join(' ').toLowerCase();
    const glyph = { capture: 'keyview', regionCapture: 'capture' }[id] || id;
    return { id, glyph, name, hint, keys, terms, command, variant };
  });
});

const byId = new Map(options.map((option) => [option.id, option]));
export const optionFor = (id) => byId.get(id);

export const availableOptions = (context) => options.filter(({ command }) => isAvailable(command, context));
