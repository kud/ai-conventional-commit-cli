const DRAIN_MS = 30;
const CTRL_C = '\x03';

// The terminal keeps whatever is typed during a wait and hands it to the next prompt, where
// an impatient Enter would accept a suggestion nobody has read yet.
export const discardTypeAhead = async (): Promise<void> => {
  const { stdin } = process;
  if (!stdin.isTTY) return;

  let typed = '';
  const collect = (chunk: Buffer | string) => {
    typed += chunk.toString();
  };
  stdin.setRawMode(true);
  stdin.on('data', collect);
  await new Promise((resolve) => setTimeout(resolve, DRAIN_MS));
  stdin.off('data', collect);
  stdin.pause();
  stdin.setRawMode(false);

  if (typed.includes(CTRL_C)) process.kill(process.pid, 'SIGINT');
};
