// 11-12：deepseek-flash 偶尔把工具参数里的字符串值漏掉引号，比如
//   {"key": "group:1", "messages": 行，我先上去\n面九点下, "token": "abc"}
// DSH 的 DeepSeek 适配器解析失败就整轮作废（MALFORMED_RESPONSE）。
// 这里只做一件窄事：整段解析失败时，把「"字段": 」后面那段自己解析不了的值当成纯文本包回字符串；
// 修完必须能解析成对象才用，否则原样返回，照旧报错。
// 这个函数会被 scripts/patch-dsh-tool-json.mjs 原样内联进 DSH 适配器，所以不能 import 任何东西。
function __qqRepairToolJson(src) {
	// 只修短的（发消息这类）：正则在很长的坏 JSON 上会退化成平方级，超过 2 万字直接照旧报错
	if (typeof src !== "string" || src.length === 0 || src.length > 20000) return src;

	try {
		JSON.parse(src);

		return src;
	} catch {
		// 解析不了才往下修
	}

	const fieldValue = /("[A-Z_]\w*"\s*:\s*)([\s\S]*?)(?=\s*,\s*"[A-Z_]\w*"\s*:|\s*\}\s*$)/gi;
	let changed = false;
	let bad = false;
	const out = src.replaceAll(fieldValue, (whole, head, value) => {
		const raw = value.trim();

		if (raw === "") {
			bad = true;

			return whole;
		}

		try {
			JSON.parse(raw);

			return whole;
		} catch {
			// 这一段自己解析不了，下面当纯文本包回去
		}

		if (raw[0] === "[" || raw[0] === "{") {
			bad = true;

			return whole;
		}

		let text = raw;

		if (text[0] === "\"") text = text.slice(1);
		if (text.length > 0 && text.at(-1) === "\"" && text.at(-2) !== "\\") text = text.slice(0, -1);

		changed = true;

		return head + JSON.stringify(text);
	});

	if (!changed || bad) return src;

	try {
		const parsed = JSON.parse(out);

		if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) return src;
	} catch {
		return src;
	}

	try {
		console.warn(`[qq-bridge] DeepSeek 工具参数漏了引号，已补回（${out.length} 字）`);
	} catch {
		// 没有 console 也不影响
	}

	return out;
}

export { __qqRepairToolJson };
