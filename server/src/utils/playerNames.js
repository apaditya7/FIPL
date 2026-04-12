const PERSON_NAME_ALIASES = new Map([
  ['philsalt', 'philipsalt'],
  ['vaibhavsuryavanshi', 'vaibhavsooryavanshi'],
]);

function tokenizePersonName(name) {
  return name?.toLowerCase().match(/[a-z0-9]+/g) || [];
}

function applyAlias(normalized) {
  return PERSON_NAME_ALIASES.get(normalized) || normalized;
}

export function getPersonNameVariants(name) {
  const tokens = tokenizePersonName(name);
  const variants = new Set();
  const normalized = applyAlias(tokens.join(''));

  if (normalized) {
    variants.add(normalized);
  }

  let start = 0;
  while (start < tokens.length && tokens[start].length === 1) {
    start += 1;
  }

  if (start > 0) {
    const withoutLeadingInitials = applyAlias(tokens.slice(start).join(''));
    if (withoutLeadingInitials) {
      variants.add(withoutLeadingInitials);
    }
  }

  return variants;
}

export function normalizePersonName(name) {
  return getPersonNameVariants(name).values().next().value || '';
}

export function personNameMatches(leftName, rightName) {
  const leftVariants = getPersonNameVariants(leftName);
  const rightVariants = getPersonNameVariants(rightName);

  for (const leftVariant of leftVariants) {
    if (rightVariants.has(leftVariant)) {
      return true;
    }
  }

  return false;
}
