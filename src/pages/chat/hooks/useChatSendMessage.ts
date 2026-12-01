import type { Dispatch, MutableRefObject, SetStateAction } from "react";

import { hasAvailableProvider } from "@/features/ai/providers/utils";
import { getAvailableProviders, getChatSession } from "@/features/backend/api";
import { resolveAgentModel } from "@/features/agent/model";
import { getErrorMessage } from "@/features/app/appHelpers";
import { getGlobalPrompt } from "@/features/app/globalPrompt";
import { runChatAgentTurn } from "@/pages/chat/chatAgentTurn";
import type { AgentItem, Message, ResolvedLLMSettings, SessionItem } from "@/types/chat";
import { buildTypingMessage, nowTime } from "@/pages/chat/utils";
import { finalizeAssistantMessage } from "@/pages/chat/activity";
import { resolveConversationParticipants } from "@/pages/chat/conversationTarget";

type SendMessageDeps = {
  agents: AgentItem[];
  targetAgentId: string | null;
  conversationLockRef: MutableRefObject<boolean>;
  canSend: boolean;
  currentSessionId: string | null;
  ensureSession: (text: string) => Promise<SessionItem>;
  inputValue: string;
  messages: Message[];
  modes: string[];
  persistMessage: (sessionId: string, message: Message) => Promise<void>;
  refreshSessions: (modes: string[], nextSessionId: string | null) => Promise<void>;
  resolveProviderSettings: () => Promise<ResolvedLLMSettings>;
  setInputValue: Dispatch<SetStateAction<string>>;
  setIsLoading: Dispatch<SetStateAction<boolean>>;
  setMessages: Dispatch<SetStateAction<Message[]>>;
  setOpenSelectedModeSignal: Dispatch<SetStateAction<number>>;
  setResourceCost: Dispatch<SetStateAction<number>>;
  setResourceToken: Dispatch<SetStateAction<number>>;
  maxAgentSteps?: number | null;
};

class MessageSaveError extends Error {}

const DEFAULT_MAX_AGENT_STEPS = 12;

const finishAssistantMessage = (
  setMessages: Dispatch<SetStateAction<Message[]>>,
  typingMessageId: string,
  nextMessage: Message
) => {
  setMessages((prev) => finalizeAssistantMessage(prev, typingMessageId, nextMessage));
};

const updateStreamingStatusMessage = (
  setMessages: Dispatch<SetStateAction<Message[]>>,
  messageId: string,
  nextText: string,
  messageType: Message["type"] = "typing"
) => {
  setMessages((prev) =>
    prev.map((entry) =>
      entry.id === messageId
        ? {
            ...entry,
            type: messageType,
            isStreaming: true,
            text: nextText,
          }
        : entry
    )
  );
};

function updateUsageMetrics(
  totalTokens: number,
  setResourceToken: Dispatch<SetStateAction<number>>,
  setResourceCost: Dispatch<SetStateAction<number>>
) {
  if (totalTokens <= 0) {
    return;
  }

  setResourceToken((prev) => Math.min(9999, prev + totalTokens));
  const estimatedCost = totalTokens * 0.000005;
  setResourceCost((prev) => Number((prev + estimatedCost).toFixed(3)));
}

function createAssistantMessage(base: Message, text: string): Message {
  return {
    ...base,
    type: "text",
    isStreaming: false,
    byline: nowTime(),
    text,
  };
}

export function useChatSendMessage({
  agents,
  targetAgentId,
  conversationLockRef,
  canSend,
  currentSessionId,
  ensureSession,
  inputValue,
  messages,
  modes,
  persistMessage,
  refreshSessions,
  resolveProviderSettings,
  setInputValue,
  setIsLoading,
  setMessages,
  setOpenSelectedModeSignal,
  setResourceCost,
  setResourceToken,
  maxAgentSteps = DEFAULT_MAX_AGENT_STEPS,
}: SendMessageDeps) {
  const sendMessage = async (): Promise<void> => {
    if (!canSend || conversationLockRef.current) {
      return;
    }

    const text = inputValue.trim();
    if (!text) {
      return;
    }

    const participants = resolveConversationParticipants(agents, targetAgentId);
    const firstParticipant = participants[0];
    if (!firstParticipant) return;
    conversationLockRef.current = true;

    const isFirstMessageInFreshSession = currentSessionId === null && messages.length === 0;
    if (isFirstMessageInFreshSession && !targetAgentId) {
      setOpenSelectedModeSignal((prev) => prev + 1);
    }

    const userMessage: Message = {
      id: `user-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      side: "user",
      sender: "User",
      byline: nowTime(),
      avatarText: "U",
      type: "text",
      text,
    };

    const typingMessage = buildTypingMessage(firstParticipant);
    setMessages((prev) => [...prev, userMessage, typingMessage]);
    setInputValue("");
    setIsLoading(true);

    let activeSessionId: string | null = null;
    let activeAssistantMessage = typingMessage;

    try {
      const session = await ensureSession(text);
      // 한 요청의 관리·응답 단계는 같은 버전의 전역 지침을 사용합니다.
      const [sessionDetail, globalPrompt] = await Promise.all([
        getChatSession(session.id),
        getGlobalPrompt(),
      ]);
      if (
        sessionDetail.session.modeName !== session.modeName ||
        (sessionDetail.session.agentId ?? null) !== targetAgentId
      ) {
        throw new Error("대화 대상이 일치하지 않습니다. 대화를 다시 열어 주세요.");
      }
      const history = [...sessionDetail.messages, userMessage];
      await persistMessage(session.id, userMessage);
      activeSessionId = session.id;
      const agentScope = targetAgentId
        ? { modeName: sessionDetail.session.modeName, agentId: targetAgentId }
        : null;
      const [currentSettings, availableProviders] = await Promise.all([
        resolveProviderSettings(),
        getAvailableProviders().catch(() => []),
      ]);

      if (!hasAvailableProvider(availableProviders) && currentSettings.providerId !== "custom") {
        throw new Error(
          "사용 가능한 모델이 없습니다. 우측 상단의 사용자 버튼을 눌러 Provider를 설정하세요."
        );
      }
      const modelContext = { activeSettings: currentSettings, availableProviders };
      const recordMessage = async (message: Message) => {
        try {
          await persistMessage(session.id, message);
        } catch (error) {
          throw new MessageSaveError(`대화 기록을 저장하지 못했습니다. ${getErrorMessage(error)}`);
        }
        history.push(message);
      };

      // 앞선 참여자의 도구 기록과 답변을 같은 세션에 저장한 뒤 다음 참여자를 실행합니다.
      for (const agent of participants) {
        if (agent !== firstParticipant) {
          activeAssistantMessage = buildTypingMessage(agent);
          const placeholder = activeAssistantMessage;
          setMessages((prev) => [...prev, placeholder]);
        }
        const reply = activeAssistantMessage;
        let completed: Message;
        try {
          const activeSettings = await resolveAgentModel(agent.model, modelContext);
          const response = await runChatAgentTurn({
            agent,
            participants,
            scope: agentScope,
            text,
            globalPrompt,
            projectPaths: sessionDetail.session.projectPaths,
            activeSettings,
            history,
            maxAgentSteps,
            onProgress: (description, type) =>
              updateStreamingStatusMessage(setMessages, reply.id, description, type),
            onToolMessage: async (message) => {
              await recordMessage(message);
              setMessages((prev) => [...prev, message]);
            },
          });
          completed = createAssistantMessage(reply, response.text);
          updateUsageMetrics(response.totalTokens, setResourceToken, setResourceCost);
        } catch (error) {
          if (error instanceof MessageSaveError) throw error;
          completed = {
            ...createAssistantMessage(reply, `응답 실패: ${getErrorMessage(error)}`),
            icon: "error",
          };
        }
        await recordMessage(completed);
        finishAssistantMessage(setMessages, reply.id, completed);
      }
    } catch (error) {
      const reason = getErrorMessage(error);
      if (!activeSessionId) {
        // 저장 전에 실패한 입력은 다시 보낼 수 있게 복구합니다.
        setMessages((prev) => prev.filter((message) => message.id !== userMessage.id));
        setInputValue((draft) => draft || inputValue);
      }
      const errorMessage: Message = {
        id: activeAssistantMessage.id,
        side: "status",
        type: "status",
        statusText: reason,
      };
      finishAssistantMessage(setMessages, activeAssistantMessage.id, errorMessage);

      if (activeSessionId) {
        try {
          await persistMessage(activeSessionId, errorMessage);
        } catch {
          // 저장소 오류도 화면에서 확인할 수 있도록 원래 안내를 유지합니다.
        }
      }
    } finally {
      if (activeSessionId) {
        try {
          await refreshSessions(modes, activeSessionId);
        } catch (error) {
          const reason = getErrorMessage(error);
          setMessages((prev) => [
            ...prev,
            {
              id: crypto.randomUUID(),
              side: "status",
              type: "status",
              statusText: `대화 목록을 갱신하지 못했습니다. ${reason}`,
            },
          ]);
        }
      }
      conversationLockRef.current = false;
      setIsLoading(false);
    }
  };

  return { sendMessage };
}
