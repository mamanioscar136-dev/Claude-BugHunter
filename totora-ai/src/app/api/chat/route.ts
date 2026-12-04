import { apiRoute, HttpError, parseBody } from "@/lib/server/api";
import { ChatSend } from "@/lib/server/schemas";
import { handleChat } from "@/lib/server/chat";
import { BudgetExceededError, AIError } from "@/lib/ai/types";

export const maxDuration = 60;

export const POST = apiRoute(async ({ req, user }) => {
  const b = await parseBody(req, ChatSend);
  try {
    return await handleChat(user.id, b);
  } catch (e) {
    if (e instanceof BudgetExceededError) throw new HttpError(402, e.message);
    if (e instanceof AIError) throw new HttpError(502, `Proveedor de IA: ${e.message}`);
    throw e;
  }
});
