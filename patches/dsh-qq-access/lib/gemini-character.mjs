export const geminiPortraitStyle = '纯 2D 日系动漫，细线稿和柔和赛璐璐上色，沿用参考图原有画风';
export const geminiPortraitNegative = 'photograph, realistic skin, 3D render, cosplay, doll, photorealism, both eyes the same color, two yellow eyes, two pink eyes, five pointed clip, multiple hair clips';

export function geminiPortraitPrompt(scene) {
  return [
    '2D anime character illustration, cel shading, line art, heterochromia, one vivid magenta eye and one warm golden eye. Gemini 的同人拟人形象「哈基米」，单人立绘。',
    '复用参考立绘的淡蓝紫长发和粉紫发梢，水波纹长发垂到腰下，两侧各有一个小卷发团，头顶一根弯呆毛。紫蓝猫耳，耳内淡粉，背后一条蓬松的蓝紫猫尾。沿用参考立绘的小巧脸型、五官、头身比例和服装。',
    '异色瞳是重点，一只玫粉紫眼睛，一只琥珀金眼睛。画面左边眼睛是粉紫，右边眼睛是金黄。画面右侧刘海别一枚闪亮的彩虹四角钻石星发夹。',
    '衣服为深靛蓝与紫色的星空主题套装。黑色高领系一枚浅色菱形星饰，带长款敞开袖、奶白荷叶边、紫色交叉腰带和金色小星点。俏皮带一点得意的微笑。',
    scene ? `本张的场景或动作：${scene}。延续上述发型、眼睛、发夹与服装设计。` : '干净的淡色星空背景，正面四分之三角度的半身角色立绘，两只眼睛和猫耳清晰可见。',
  ].join('');
}

const geminiModelNames = {
  'gemini-3.5-flash-lite': 'Google Gemini 3.5 Flash-Lite',
  'gemini-3.1-flash-lite': 'Google Gemini 3.1 Flash-Lite',
};

export function describeChatModel(selection) {
  if (!selection?.provider || !selection?.model) return '';
  const { provider, model } = selection;
  const label = provider === 'google' ? geminiModelNames[model] : undefined;
  return `${label ?? model}（${provider}/${model}）`;
}

export function chatModelInstruction(selection) {
  const model = describeChatModel(selection);
  return model ? `当前 QQ 对话实际使用的聊天模型是 ${model}。有人问你是什么 AI、哪个模型或哪个版本时，可以公开如实回答这个型号。角色昵称和绘图模型与聊天型号分别回答。` : '';
}
