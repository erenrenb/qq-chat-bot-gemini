import { readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';

export function douyinConversationQuery(current, previous, senderId, at) {
  const followUp = /^(?:有链接吗|那个梗是什么|那个视频呢|然后呢|还有类似的吗|还有吗)[。？！?!\s]*$/u;
  if (!followUp.test(current)) return current;
  const earlier = previous.findLast((row) => row.direction === 'in' && row.senderId === senderId
    && Number(at) - Number(row.time) >= 0 && Number(at) - Number(row.time) <= 120);
  return earlier?.text ? `${earlier.text}\n${current}` : current;
}

export async function douyinConversationContext(config, text, { limit = 2, now = Date.now() } = {}) {
  if (!String(text ?? '').trim()) return [];
  const siblingHome = config.configPath ? join(dirname(dirname(config.configPath)), 'douyin-duty') : '';
  const home = String(process.env.DSH_DOUYIN_HOME ?? '').trim() || siblingHome;
  if (!home) return [];
  try {
    const [source, { recallSelections }] = await Promise.all([
      readFile(join(resolve(home), 'ledger.json'), 'utf8'),
      import('../../dsh-douyin-life/lib/selection.mjs'),
    ]);
    // Read only public video picks. The same ledger also contains account interactions.
    return recallSelections(JSON.parse(source).picks, text, { limit, now });
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ERR_MODULE_NOT_FOUND' || error instanceof SyntaxError) return [];
    throw error;
  }
}
