import { pathToFileURL } from 'node:url';

export function parseArgs(args, options, { multiple = false } = {}) {
  const values = {};
  const inputs = [];
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (arg === '--') {
      inputs.push(...args.slice(i + 1));
      break;
    }
    if (!arg.startsWith('--')) {
      inputs.push(arg);
      continue;
    }
    const equals = arg.indexOf('=');
    const key = equals === -1 ? arg.slice(2) : arg.slice(2, equals);
    if (!Object.hasOwn(options, key)) throw new Error(`Unknown option: ${arg}`);
    if (Object.hasOwn(values, key)) throw new Error(`Duplicate option: ${arg}`);
    if (options[key] === Boolean) {
      if (equals !== -1) throw new Error(`${arg.slice(0, equals)} takes no value`);
      values[key] = true;
    } else {
      const value = equals === -1 ? args[++i] : arg.slice(equals + 1);
      if (equals === -1 && (value === undefined || value.startsWith('--'))) throw new Error(`Missing value for ${arg}`);
      values[key] = options[key](value);
    }
  }
  if (!inputs.length || (!multiple && inputs.length !== 1)) throw new Error('Expected input file(s)');
  return { inputs, values };
}

export function number(label, min, max, integer = false) {
  return input => {
    const value = Number(input);
    if (!input.trim() || !Number.isFinite(value) || value < min || value > max ||
        (integer && !Number.isInteger(value))) {
      throw new Error(`${label} must be ${integer ? 'an integer' : 'a number'} between ${min} and ${max}`);
    }
    return value;
  };
}

export function runCLI(url, usage, main) {
  if (!process.argv[1] || url !== pathToFileURL(process.argv[1]).href) return;
  const args = process.argv.slice(2);
  if (args.includes('--help') || args.length === 0) {
    console.log(usage);
    return;
  }
  main(args).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
