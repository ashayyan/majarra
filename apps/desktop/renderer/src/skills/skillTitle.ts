/** A skill's name as words: "expense-report" reads "Expense report". The name itself is what a chat takes after a slash. */
export function skillTitle(name: string): string {
  const words = name.replace(/[-_]+/g, ' ').trim();
  return words === '' ? name : words[0]?.toUpperCase() + words.slice(1);
}
