export const commandAliases = {
  "00": ["expense"], "01": ["meter"], "08": ["bill"],
  "11": ["enable", "enable expense"], "12": ["disable", "disable expense"], "99": ["help", "commands"],
};
export const localCommands = Object.entries(commandAliases).map(([code, aliases]) => ({ code, aliases }));

export function commandParser<T extends { code: string; aliases: string[] }>(registry: T[]) {
  const routes = registry.flatMap(definition => [definition.code, ...definition.aliases].map(alias => ({
    definition, alias,
  }))).sort((left, right) => right.alias.length - left.alias.length).map(({ definition, alias }) => ({
    definition,
    pattern: new RegExp(`^${alias.replaceAll(" ", "\\s+")}(?=$|\\s|-)`, "i"),
  }));

  return function parseCommand(text: string) {
    for (const { definition, pattern } of routes) {
      const name = pattern.exec(text);
      if (!name) continue;
      // A dash touching the command, or surrounded by spaces, is a separator.
      // A negative value entered after a space remains a signed argument.
      const rest = text.slice(name[0].length).replace(/^(?:-\s*|\s+-\s+)/, "");
      return { definition, args: rest.trim() };
    }
    return null;
  };
}
