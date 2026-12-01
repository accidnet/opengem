import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { invoke } from "@tauri-apps/api/core";

import { ModelSelect } from "@/components/ModelSelect";
import { normalizeProjectPath } from "@/lib/projectPaths";
import { getErrorMessage } from "@/features/app/appHelpers";
import type { Mode, ModeIcon } from "@/features/app/config/appData";
import type { AgentColor, AgentItem, AgentRole, SessionItem } from "@/types/chat";
import type { useAppUpdater } from "@/hooks/useAppUpdater";

import { AgentSettingsModal } from "./left-panel/AgentSettingsModal";
import { AgentsSection } from "./left-panel/AgentsSection";
import { DEFAULT_AGENT_MODEL } from "./left-panel/constants";
import { ModeSection } from "./left-panel/ModeSection";
import { ModeSettingsModal } from "./left-panel/ModeSettingsModal";
import { ToolsSection } from "./left-panel/ToolsSection";
import type {
  AgentIconOption,
  AgentSettingsTab,
  DraftAgentItem,
  DraftModeItem,
} from "./left-panel/types";
import { parseConfigList } from "./left-panel/utils";

// 실제 도구 상태를 표시할 때 사이드바 목록을 다시 켭니다.
const SHOW_ENABLED_TOOLS = false;

type QuickEditAgentDraft = {
  name: string;
  model: string;
  role: AgentRole;
  active: boolean;
};

type QuickEditPopoverPosition = {
  top: number;
  left: number;
};

type QuickEditPopoverAnchor = {
  top: number;
  bottom: number;
  right: number;
};

type LeftPanelProps = {
  onOpenSchedules: () => void;
  onOpenPlugins: () => void;
  modes: readonly Mode[];
  selectedMode: Mode;
  openSelectedModeSignal: number;
  onModeSelect: (mode: Mode) => void | Promise<void>;
  onSaveModeSettings: (
    nextModes: Mode[],
    nextModeIcons: Record<Mode, ModeIcon>,
    nextSelectedMode: Mode,
    modeItems: Array<{
      name: Mode;
      originalName?: Mode;
      projectPaths?: string[];
      defaultModel?: string;
    }>
  ) => void | Promise<void>;
  onSaveAgents: (nextAgents: AgentItem[]) => void | Promise<void>;
  getModeIcon: (mode: Mode) => ModeIcon;
  getModeProjectPaths: (mode: Mode) => string[];
  getModeDefaultModel: (mode: Mode) => string;
  agents: AgentItem[];
  onAgentChat: (agent: AgentItem) => void;
  onNewAgentChat: (agent: AgentItem) => void;
  agentSessions: SessionItem[];
  isConversationBusy: boolean;
  currentAgentId: string | null;
  sessionsByMode: Record<Mode, SessionItem[]>;
  onSessionSelect: (session: SessionItem) => void | Promise<void>;
  onSessionDelete: (session: SessionItem) => void | Promise<void>;
  tools: string[];
  updater: ReturnType<typeof useAppUpdater>;
};

export function LeftPanel({
  onOpenSchedules,
  onOpenPlugins,
  modes,
  selectedMode,
  openSelectedModeSignal,
  onModeSelect,
  onSaveModeSettings,
  onSaveAgents,
  getModeIcon,
  getModeProjectPaths,
  getModeDefaultModel,
  agents,
  onAgentChat,
  onNewAgentChat,
  agentSessions,
  isConversationBusy,
  currentAgentId,
  sessionsByMode,
  onSessionSelect,
  onSessionDelete,
  tools,
  updater,
}: LeftPanelProps) {
  const [openModes, setOpenModes] = useState<Record<Mode, boolean>>({});
  const [isModeSettingsOpen, setIsModeSettingsOpen] = useState(false);
  const [isAgentSettingsOpen, setIsAgentSettingsOpen] = useState(false);
  const [agentSettingsTab, setAgentSettingsTab] = useState<AgentSettingsTab>("create");
  const [newModeName, setNewModeName] = useState("");
  const [newModeIcon, setNewModeIcon] = useState<ModeIcon>("tune");
  const [newModeProjectPaths, setNewModeProjectPaths] = useState<string[]>([]);
  const [newModeDefaultModel, setNewModeDefaultModel] = useState(DEFAULT_AGENT_MODEL);
  const [modeNameError, setModeNameError] = useState("");
  const [draftModes, setDraftModes] = useState<DraftModeItem[]>([]);
  const [draftAgents, setDraftAgents] = useState<DraftAgentItem[]>([]);
  const [newAgentName, setNewAgentName] = useState("");
  const [newAgentIcon, setNewAgentIcon] = useState<AgentIconOption>("smart_toy");
  const [newAgentCharacterId, setNewAgentCharacterId] = useState("");
  const [newAgentColor, setNewAgentColor] = useState<AgentColor>("indigo");
  const [newAgentModel, setNewAgentModel] = useState(DEFAULT_AGENT_MODEL);
  const [newAgentPrompt, setNewAgentPrompt] = useState("");
  const [newAgentTools, setNewAgentTools] = useState("");
  const [newAgentMcpServers, setNewAgentMcpServers] = useState("");
  const [newAgentSkills, setNewAgentSkills] = useState("");
  const [agentNameError, setAgentNameError] = useState("");
  const [quickEditAgentIndex, setQuickEditAgentIndex] = useState<number | null>(null);
  const [quickEditAgentDraft, setQuickEditAgentDraft] = useState<QuickEditAgentDraft | null>(null);
  const [quickEditPopoverPosition, setQuickEditPopoverPosition] =
    useState<QuickEditPopoverPosition | null>(null);
  const [quickEditPopoverAnchor, setQuickEditPopoverAnchor] =
    useState<QuickEditPopoverAnchor | null>(null);
  const [quickEditError, setQuickEditError] = useState("");
  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const isSavingSettingsRef = useRef(false);
  const suppressOverlayCloseRef = useRef(false);
  const quickEditPopoverRef = useRef<HTMLElement | null>(null);
  const draftModeIdRef = useRef(0);
  const draftAgentIdRef = useRef(0);
  const isSettingsOpen = isModeSettingsOpen || isAgentSettingsOpen;

  useEffect(() => {
    setOpenModes((prev) => {
      const next = { ...prev };
      modes.forEach((mode) => {
        if (next[mode] === undefined) {
          next[mode] = mode === selectedMode;
        }
      });

      Object.keys(next).forEach((mode) => {
        if (!modes.includes(mode)) {
          delete next[mode];
        }
      });

      return next;
    });
  }, [modes, selectedMode]);

  useEffect(() => {
    setOpenModes((prev) => ({
      ...prev,
      [selectedMode]: true,
    }));
  }, [openSelectedModeSignal, selectedMode]);

  useEffect(() => {
    if (!isSettingsOpen) {
      return;
    }

    const handleEscape = (event: globalThis.KeyboardEvent) => {
      if (event.key === "Escape" && !isSavingSettingsRef.current) {
        if (isAgentSettingsOpen) {
          setIsAgentSettingsOpen(false);
          return;
        }

        setIsModeSettingsOpen(false);
      }
    };

    window.addEventListener("keydown", handleEscape);
    return () => window.removeEventListener("keydown", handleEscape);
  }, [isAgentSettingsOpen, isSettingsOpen]);

  useEffect(() => {
    if (!isSettingsOpen) {
      return;
    }

    const handleMouseUp = () => {
      window.setTimeout(() => {
        suppressOverlayCloseRef.current = false;
      }, 0);
    };

    window.addEventListener("mouseup", handleMouseUp);
    return () => window.removeEventListener("mouseup", handleMouseUp);
  }, [isSettingsOpen]);

  useEffect(() => {
    if (!quickEditPopoverAnchor || !quickEditPopoverRef.current) {
      return;
    }

    const reposition = () => {
      if (!quickEditPopoverRef.current) {
        return;
      }

      const viewportPadding = 8;
      const popoverWidth = quickEditPopoverRef.current.offsetWidth;
      const popoverHeight = quickEditPopoverRef.current.offsetHeight;
      const preferredLeft = quickEditPopoverAnchor.right - popoverWidth;
      const preferredTop = quickEditPopoverAnchor.bottom + 6;
      const fallbackTop = quickEditPopoverAnchor.top - popoverHeight - 6;

      const nextLeft = Math.min(
        Math.max(preferredLeft, viewportPadding),
        Math.max(viewportPadding, window.innerWidth - popoverWidth - viewportPadding)
      );
      const nextTop =
        preferredTop + popoverHeight + viewportPadding <= window.innerHeight
          ? preferredTop
          : Math.max(
              viewportPadding,
              Math.min(fallbackTop, window.innerHeight - popoverHeight - viewportPadding)
            );

      setQuickEditPopoverPosition((prev) => {
        if (prev && prev.top === nextTop && prev.left === nextLeft) {
          return prev;
        }
        return { top: nextTop, left: nextLeft };
      });
    };

    reposition();
    window.addEventListener("resize", reposition);
    return () => window.removeEventListener("resize", reposition);
  }, [quickEditPopoverAnchor, quickEditAgentDraft, quickEditError]);

  const openModeSettings = () => {
    setDraftModes(
      modes.map((mode, index) => ({
        id: `saved-${index}-${mode}`,
        name: mode,
        icon: getModeIcon(mode),
        originalName: mode,
        projectPaths: [...getModeProjectPaths(mode)],
        defaultModel: getModeDefaultModel(mode),
      }))
    );
    setNewModeName("");
    setNewModeIcon("tune");
    setNewModeProjectPaths([]);
    setNewModeDefaultModel(getModeDefaultModel(selectedMode));
    setModeNameError("");
    setIsModeSettingsOpen(true);
  };

  const openAgentSettings = () => {
    setDraftAgents(
      agents.map((agent, index) => ({ ...agent, id: `saved-agent-${index}-${agent.name}` }))
    );
    setAgentSettingsTab("create");
    setNewAgentName("");
    setNewAgentIcon("smart_toy");
    setNewAgentCharacterId("");
    setNewAgentColor("indigo");
    setNewAgentModel(getModeDefaultModel(selectedMode));
    setNewAgentPrompt("");
    setNewAgentTools("");
    setNewAgentMcpServers("");
    setNewAgentSkills("");
    setAgentNameError("");
    setIsAgentSettingsOpen(true);
  };

  const closeModeSettings = () => {
    if (isSavingSettingsRef.current) return;
    setIsModeSettingsOpen(false);
  };

  const closeAgentSettings = () => {
    if (isSavingSettingsRef.current) return;
    setIsAgentSettingsOpen(false);
  };

  const toggleModeOpen = (mode: Mode) => {
    setOpenModes((prev) => ({
      ...prev,
      [mode]: !prev[mode],
    }));
  };

  const handleModeClick = (mode: Mode) => {
    void onModeSelect(mode);
    setOpenModes((prev) => ({ ...prev, [mode]: true }));
  };

  const handleCreateMode = () => {
    const trimmedName = newModeName.trim();
    if (!trimmedName) {
      setModeNameError("모드 이름을 입력해줘.");
      return;
    }

    const exists = draftModes.some(
      (mode) => mode.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (exists) {
      setModeNameError("이미 같은 이름의 모드가 있어.");
      return;
    }

    draftModeIdRef.current += 1;
    setDraftModes((prev) => [
      ...prev,
      {
        id: `draft-${draftModeIdRef.current}`,
        name: trimmedName,
        icon: newModeIcon,
        projectPaths: [...newModeProjectPaths],
        defaultModel: newModeDefaultModel.trim() || DEFAULT_AGENT_MODEL,
      },
    ]);
    setModeNameError("");
    setNewModeName("");
    setNewModeIcon("tune");
    setNewModeProjectPaths([]);
    setNewModeDefaultModel(getModeDefaultModel(selectedMode));
  };

  const handleCreateModeOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleCreateMode();
    }
  };

  const handleDraftModeNameChange = (id: string, value: string) => {
    setDraftModes((prev) => prev.map((mode) => (mode.id === id ? { ...mode, name: value } : mode)));
    if (modeNameError) {
      setModeNameError("");
    }
  };

  const handleDraftModeIconChange = (id: string, icon: ModeIcon) => {
    setDraftModes((prev) => prev.map((mode) => (mode.id === id ? { ...mode, icon } : mode)));
  };

  const addProjectPathToMode = (modeId: string, rawValue: string) => {
    const normalizedPath = normalizeProjectPath(rawValue);
    if (!normalizedPath) {
      return false;
    }

    let didAdd = false;
    setDraftModes((prev) =>
      prev.map((mode) => {
        if (mode.id !== modeId) {
          return mode;
        }

        const exists = mode.projectPaths.some(
          (projectPath) => projectPath.toLowerCase() === normalizedPath.toLowerCase()
        );
        if (exists) {
          return mode;
        }

        didAdd = true;
        return {
          ...mode,
          projectPaths: [...mode.projectPaths, normalizedPath],
        };
      })
    );

    return didAdd;
  };

  const handleAddDraftModeProjectPath = (id: string, value: string) => {
    addProjectPathToMode(id, value);
  };

  const handleRemoveDraftModeProjectPath = (id: string, projectPath: string) => {
    setDraftModes((prev) =>
      prev.map((mode) =>
        mode.id === id
          ? {
              ...mode,
              projectPaths: mode.projectPaths.filter((item) => item !== projectPath),
            }
          : mode
      )
    );
  };

  const pickProjectFolder = async () => {
    const selected = await invoke<string | null>("pick_project_folder");
    return selected ? normalizeProjectPath(selected) : "";
  };

  const handlePickNewModeProjectPath = async () => {
    const selectedPath = await pickProjectFolder();
    if (!selectedPath) {
      return;
    }

    setNewModeProjectPaths((prev) => {
      const exists = prev.some(
        (projectPath) => projectPath.toLowerCase() === selectedPath.toLowerCase()
      );
      if (exists) {
        return prev;
      }

      return [...prev, selectedPath];
    });
  };

  const handleRemoveNewModeProjectPath = (projectPath: string) => {
    setNewModeProjectPaths((prev) => prev.filter((item) => item !== projectPath));
  };

  const handlePickDraftModeProjectPath = async (id: string) => {
    const selectedPath = await pickProjectFolder();
    if (!selectedPath) {
      return;
    }

    handleAddDraftModeProjectPath(id, selectedPath);
  };

  const handleMoveDraftMode = (index: number, direction: "up" | "down") => {
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex <= 0 || targetIndex >= draftModes.length) {
      return;
    }

    setDraftModes((prev) => {
      const next = [...prev];
      [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
      return next;
    });
  };

  const handleRemoveDraftMode = (id: string) => {
    setDraftModes((prev) => prev.filter((mode) => mode.id !== id));
  };

  const handleResetDraftModes = () => {
    setDraftModes([
      {
        id: "saved-0-Orchestration",
        name: "Orchestration",
        icon: "smart_toy",
        originalName: modes[0] || "Orchestration",
        projectPaths: [],
        defaultModel: getModeDefaultModel(modes[0] || "Orchestration"),
      },
    ]);
    setNewModeName("");
    setNewModeIcon("tune");
    setNewModeProjectPaths([]);
    setNewModeDefaultModel(getModeDefaultModel(modes[0] || "Orchestration"));
    setModeNameError("");
  };

  const handleModeSettingsOverlayClick = () => {
    if (suppressOverlayCloseRef.current) {
      suppressOverlayCloseRef.current = false;
      return;
    }

    closeModeSettings();
  };

  const handleSaveModeSettings = async () => {
    if (isConversationBusy || isSavingSettingsRef.current) return;
    const normalizedModes = draftModes.map((mode) => ({
      ...mode,
      name: mode.name.trim(),
      defaultModel: mode.defaultModel?.trim() || DEFAULT_AGENT_MODEL,
      projectPaths: mode.projectPaths
        .map((projectPath) => normalizeProjectPath(projectPath))
        .filter((projectPath, index, items) => {
          if (!projectPath) {
            return false;
          }

          return (
            items.findIndex((item) => item.toLowerCase() === projectPath.toLowerCase()) === index
          );
        }),
    }));

    if (normalizedModes.length === 0) {
      setModeNameError("최소 한 개의 모드는 필요해.");
      return;
    }

    if (normalizedModes.some((mode) => !mode.name)) {
      setModeNameError("모드 이름을 비워둘 수 없어.");
      return;
    }

    const normalizedNames = normalizedModes.map((mode) => mode.name.toLowerCase());
    if (new Set(normalizedNames).size !== normalizedNames.length) {
      setModeNameError("이미 같은 이름의 모드가 있어.");
      return;
    }

    const nextModes = normalizedModes.map((mode) => mode.name);
    const modeItems = normalizedModes.map((mode) => ({
      name: mode.name,
      originalName: mode.originalName,
      projectPaths: mode.projectPaths,
      defaultModel: mode.defaultModel,
    }));
    const nextModeIcons = normalizedModes.reduce<Record<Mode, ModeIcon>>((acc, mode, index) => {
      acc[mode.name] = mode.icon || (index === 0 ? "smart_toy" : "tune");
      return acc;
    }, {});
    const selectedDraftMode = normalizedModes.find((mode) => mode.originalName === selectedMode);
    const nextSelectedMode = selectedDraftMode?.name || nextModes[0];

    isSavingSettingsRef.current = true;
    setIsSavingSettings(true);
    setModeNameError("");
    try {
      await onSaveModeSettings(nextModes, nextModeIcons, nextSelectedMode, modeItems);
      setIsModeSettingsOpen(false);
    } catch (error) {
      setModeNameError(getErrorMessage(error));
    } finally {
      isSavingSettingsRef.current = false;
      setIsSavingSettings(false);
    }
  };

  const handleCreateAgent = () => {
    const trimmedName = newAgentName.trim();
    if (!trimmedName) {
      setAgentNameError("에이전트 이름을 입력해줘.");
      return;
    }

    const exists = draftAgents.some(
      (agent) => agent.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (exists) {
      setAgentNameError("이미 같은 이름의 에이전트가 있어.");
      return;
    }

    const hasMain = draftAgents.some((agent) => agent.role === "main");

    draftAgentIdRef.current += 1;
    setDraftAgents((prev) => [
      ...prev,
      {
        id: `draft-agent-${draftAgentIdRef.current}`,
        agentId: crypto.randomUUID(),
        name: trimmedName,
        icon: newAgentIcon,
        characterId: newAgentCharacterId || null,
        color: newAgentColor,
        role: (hasMain ? "sub" : "main") as AgentRole,
        model: newAgentModel.trim() || DEFAULT_AGENT_MODEL,
        prompt: newAgentPrompt.trim(),
        tools: parseConfigList(newAgentTools),
        mcpServers: parseConfigList(newAgentMcpServers),
        skills: parseConfigList(newAgentSkills),
        status: "대기 중",
        active: true,
      },
    ]);
    setAgentNameError("");
    setNewAgentName("");
    setNewAgentIcon("smart_toy");
    setNewAgentCharacterId("");
    setNewAgentColor("indigo");
    setNewAgentModel(DEFAULT_AGENT_MODEL);
    setNewAgentPrompt("");
    setNewAgentTools("");
    setNewAgentMcpServers("");
    setNewAgentSkills("");
    setAgentSettingsTab("list");
  };

  const handleCreateAgentOnEnter = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key === "Enter") {
      event.preventDefault();
      handleCreateAgent();
    }
  };

  const handleDraftAgentChange = <K extends keyof DraftAgentItem>(
    id: string,
    key: K,
    value: DraftAgentItem[K]
  ) => {
    setDraftAgents((prev) =>
      prev.map((agent) => (agent.id === id ? { ...agent, [key]: value } : agent))
    );
    if (key === "name" && agentNameError) {
      setAgentNameError("");
    }
  };

  const handleRemoveDraftAgent = (id: string) => {
    setDraftAgents((prev) => {
      const filtered = prev.filter((agent) => agent.id !== id);
      const hasMain = filtered.some((agent) => agent.role === "main");

      if (hasMain || filtered.length === 0) {
        return filtered;
      }

      return filtered.map((agent, index) => ({
        ...agent,
        role: (index === 0 ? "main" : "sub") as AgentRole,
      }));
    });
  };

  const handleSetMainAgent = (id: string) => {
    setDraftAgents((prev) =>
      prev.map((agent) => ({
        ...agent,
        role: (agent.id === id ? "main" : "sub") as AgentRole,
      }))
    );
  };

  const handleMoveDraftAgent = (index: number, direction: "up" | "down") => {
    const targetIndex = direction === "up" ? index - 1 : index + 1;
    if (targetIndex < 0 || targetIndex >= draftAgents.length) {
      return;
    }

    setDraftAgents((prev) => {
      const next = [...prev];
      [next[index], next[targetIndex]] = [next[targetIndex], next[index]];
      return next;
    });
  };

  const handleAgentSettingsOverlayClick = () => {
    if (suppressOverlayCloseRef.current) {
      suppressOverlayCloseRef.current = false;
      return;
    }

    closeAgentSettings();
  };

  const handleSaveAgentSettings = async () => {
    if (isConversationBusy || isSavingSettingsRef.current) return;
    const normalizedAgents = draftAgents.map((agent, index) => ({
      agentId: agent.agentId,
      name: agent.name.trim(),
      icon: agent.icon,
      characterId: agent.characterId,
      status: agent.status,
      color: agent.color,
      active: agent.active,
      role: (agent.role ?? (index === 0 ? "main" : "sub")) as AgentRole,
      model: agent.model?.trim() || DEFAULT_AGENT_MODEL,
      prompt: agent.prompt?.trim() || "",
      tools: agent.tools || [],
      mcpServers: agent.mcpServers || [],
      skills: agent.skills || [],
    }));

    if (normalizedAgents.some((agent) => !agent.name)) {
      setAgentNameError("에이전트 이름을 비워둘 수 없어.");
      return;
    }

    const normalizedNames = normalizedAgents.map((agent) => agent.name.toLowerCase());
    if (new Set(normalizedNames).size !== normalizedNames.length) {
      setAgentNameError("이미 같은 이름의 에이전트가 있어.");
      return;
    }

    if (!normalizedAgents.some((agent) => agent.role === "main") && normalizedAgents.length > 0) {
      normalizedAgents[0].role = "main";
    }

    isSavingSettingsRef.current = true;
    setIsSavingSettings(true);
    setAgentNameError("");
    try {
      await onSaveAgents(normalizedAgents);
      setIsAgentSettingsOpen(false);
    } catch (error) {
      setAgentNameError(getErrorMessage(error));
    } finally {
      isSavingSettingsRef.current = false;
      setIsSavingSettings(false);
    }
  };

  const handleStartQuickEditAgent = (index: number, anchorRect: DOMRect) => {
    const target = agents[index];
    if (!target) {
      return;
    }

    setQuickEditAgentIndex(index);
    setQuickEditAgentDraft({
      name: target.name,
      model: target.model?.trim() || getModeDefaultModel(selectedMode),
      role: (target.role ?? (index === 0 ? "main" : "sub")) as AgentRole,
      active: Boolean(target.active),
    });
    setQuickEditPopoverAnchor({
      top: anchorRect.top,
      bottom: anchorRect.bottom,
      right: anchorRect.right,
    });
    setQuickEditPopoverPosition({
      top: Math.max(8, anchorRect.bottom + 6),
      left: Math.max(8, anchorRect.right - 280),
    });
    setQuickEditError("");
  };

  const handleQuickEditAgentChange = <K extends keyof QuickEditAgentDraft>(
    key: K,
    value: QuickEditAgentDraft[K]
  ) => {
    setQuickEditAgentDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
    if (key === "name" && quickEditError) {
      setQuickEditError("");
    }
  };

  const resetQuickEditAgent = () => {
    setQuickEditAgentIndex(null);
    setQuickEditAgentDraft(null);
    setQuickEditPopoverAnchor(null);
    setQuickEditPopoverPosition(null);
    setQuickEditError("");
  };

  const handleCancelQuickEditAgent = () => {
    if (!isSavingSettingsRef.current) resetQuickEditAgent();
  };

  const handleSaveQuickEditAgent = async () => {
    if (isConversationBusy || isSavingSettingsRef.current) return;
    if (quickEditAgentIndex === null || !quickEditAgentDraft) {
      return;
    }

    const trimmedName = quickEditAgentDraft.name.trim();
    if (!trimmedName) {
      setQuickEditError("에이전트 이름을 입력해줘.");
      return;
    }

    const duplicateName = agents.some(
      (agent, index) =>
        index !== quickEditAgentIndex &&
        agent.name.trim().toLowerCase() === trimmedName.toLowerCase()
    );
    if (duplicateName) {
      setQuickEditError("같은 이름의 에이전트가 이미 있어.");
      return;
    }

    const nextAgents = agents.map((agent, index) => {
      if (index !== quickEditAgentIndex) {
        return agent;
      }

      return {
        ...agent,
        name: trimmedName,
        model: quickEditAgentDraft.model.trim() || getModeDefaultModel(selectedMode),
        role: quickEditAgentDraft.role,
        active: quickEditAgentDraft.active,
        status: quickEditAgentDraft.active ? "Active" : "Offline",
      };
    });

    const normalizedAgents =
      quickEditAgentDraft.role === "main"
        ? nextAgents.map((agent, index) => ({
            ...agent,
            role: (index === quickEditAgentIndex ? "main" : "sub") as AgentRole,
          }))
        : nextAgents.some((agent) => agent.role === "main")
          ? nextAgents
          : nextAgents.map((agent, index) => ({
              ...agent,
              role: (index === 0 ? "main" : "sub") as AgentRole,
            }));

    isSavingSettingsRef.current = true;
    setIsSavingSettings(true);
    setQuickEditError("");
    try {
      await onSaveAgents(normalizedAgents);
      resetQuickEditAgent();
    } catch (error) {
      setQuickEditError(getErrorMessage(error));
    } finally {
      isSavingSettingsRef.current = false;
      setIsSavingSettings(false);
    }
  };

  const handleCheckUpdate = async () => {
    await updater.checkForUpdate({ install: updater.isUpdateAvailable });
  };

  return (
    <aside className="left-panel">
      <div className="workspace-intro">
        <span className="workspace-intro-icon material-symbols-outlined" aria-hidden="true">
          space_dashboard
        </span>
        <div>
          <strong>작업 공간</strong>
          <span>에이전트와 함께 만드는 곳</span>
        </div>
      </div>
      <nav className="workspace-shortcuts" aria-label="작업 공간 도구">
        <button type="button" onClick={onOpenSchedules}>
          <span className="material-symbols-outlined" aria-hidden="true">
            schedule
          </span>
          예약
        </button>
        <button type="button" onClick={onOpenPlugins}>
          <span className="material-symbols-outlined" aria-hidden="true">
            extension
          </span>
          플러그인
        </button>
      </nav>
      <fieldset
        disabled={isConversationBusy}
        style={{ border: 0, padding: 0, margin: 0, minWidth: 0 }}
      >
        <ModeSection
          modes={modes}
          selectedMode={selectedMode}
          currentAgentId={currentAgentId}
          openModes={openModes}
          getModeIcon={getModeIcon}
          sessionsByMode={sessionsByMode}
          onModeClick={handleModeClick}
          onToggleMode={toggleModeOpen}
          onOpenSettings={openModeSettings}
          onSessionSelect={onSessionSelect}
          onSessionDelete={onSessionDelete}
        />
        <AgentsSection
          key={selectedMode}
          agents={agents}
          agentSessions={agentSessions}
          onAgentChat={onAgentChat}
          onNewAgentChat={onNewAgentChat}
          onSessionSelect={onSessionSelect}
          onSessionDelete={onSessionDelete}
          currentAgentId={currentAgentId}
          onOpenSettings={openAgentSettings}
          quickEditAgentIndex={quickEditAgentIndex}
          quickEditDraft={quickEditAgentDraft}
          quickEditError={quickEditError}
          onStartQuickEditAgent={handleStartQuickEditAgent}
          onQuickEditAgentChange={handleQuickEditAgentChange}
        />
      </fieldset>
      {SHOW_ENABLED_TOOLS && <ToolsSection tools={tools} />}
      <section className="panel-block app-update-block">
        <div className="app-update-copy">
          <h3 className="section-title">앱 업데이트</h3>
          <span role="status">{updater.message}</span>
          {updater.isUpdateAvailable && (
            <span>
              {isConversationBusy ? "작업이 끝나면 설치할 수 있습니다" : "설치 시 앱이 종료됩니다"}
            </span>
          )}
        </div>
        <button
          className="app-update-btn"
          type="button"
          disabled={
            !updater.canCheck || updater.isBusy || (updater.isUpdateAvailable && isConversationBusy)
          }
          title={updater.message}
          onClick={() => void handleCheckUpdate()}
        >
          <span className="material-symbols-outlined" aria-hidden="true">
            {updater.isUpdateAvailable ? "system_update_alt" : "sync"}
          </span>
          <span>{updater.isUpdateAvailable ? "설치" : "확인"}</span>
        </button>
      </section>

      <ModeSettingsModal
        isOpen={isModeSettingsOpen}
        isBusy={isConversationBusy || isSavingSettings}
        newModeName={newModeName}
        newModeIcon={newModeIcon}
        modeNameError={modeNameError}
        draftModes={draftModes}
        newModeProjectPaths={newModeProjectPaths}
        newModeDefaultModel={newModeDefaultModel}
        suppressOverlayCloseRef={suppressOverlayCloseRef}
        onClose={closeModeSettings}
        onOverlayClick={handleModeSettingsOverlayClick}
        onNewModeNameChange={(value) => {
          setNewModeName(value);
          if (modeNameError) {
            setModeNameError("");
          }
        }}
        onNewModeIconChange={setNewModeIcon}
        onNewModeDefaultModelChange={setNewModeDefaultModel}
        onCreateMode={handleCreateMode}
        onCreateModeOnEnter={handleCreateModeOnEnter}
        onPickNewModeProjectPath={handlePickNewModeProjectPath}
        onRemoveNewModeProjectPath={handleRemoveNewModeProjectPath}
        onDraftModeNameChange={handleDraftModeNameChange}
        onDraftModeIconChange={handleDraftModeIconChange}
        onDraftModeDefaultModelChange={(id, value) => {
          setDraftModes((prev) =>
            prev.map((mode) => (mode.id === id ? { ...mode, defaultModel: value } : mode))
          );
        }}
        onPickDraftModeProjectPath={handlePickDraftModeProjectPath}
        onRemoveDraftModeProjectPath={handleRemoveDraftModeProjectPath}
        onMoveDraftMode={handleMoveDraftMode}
        onRemoveDraftMode={handleRemoveDraftMode}
        onResetDraftModes={handleResetDraftModes}
        onSave={handleSaveModeSettings}
      />

      <AgentSettingsModal
        isOpen={isAgentSettingsOpen}
        isBusy={isConversationBusy || isSavingSettings}
        agentSettingsTab={agentSettingsTab}
        newAgentName={newAgentName}
        newAgentIcon={newAgentIcon}
        newAgentCharacterId={newAgentCharacterId}
        newAgentColor={newAgentColor}
        newAgentModel={newAgentModel}
        newAgentPrompt={newAgentPrompt}
        newAgentTools={newAgentTools}
        newAgentMcpServers={newAgentMcpServers}
        newAgentSkills={newAgentSkills}
        agentNameError={agentNameError}
        draftAgents={draftAgents}
        suppressOverlayCloseRef={suppressOverlayCloseRef}
        onClose={closeAgentSettings}
        onOverlayClick={handleAgentSettingsOverlayClick}
        onTabChange={setAgentSettingsTab}
        onNewAgentNameChange={(value) => {
          setNewAgentName(value);
          if (agentNameError) {
            setAgentNameError("");
          }
        }}
        onNewAgentIconChange={setNewAgentIcon}
        onNewAgentCharacterIdChange={setNewAgentCharacterId}
        onCharacterRemoved={(id) => {
          setDraftAgents((previous) =>
            previous.map((agent) =>
              agent.characterId === id ? { ...agent, characterId: null } : agent
            )
          );
          setNewAgentCharacterId((previous) => (previous === id ? "" : previous));
        }}
        onNewAgentColorChange={setNewAgentColor}
        onNewAgentModelChange={setNewAgentModel}
        onNewAgentPromptChange={setNewAgentPrompt}
        onNewAgentToolsChange={setNewAgentTools}
        onNewAgentMcpServersChange={setNewAgentMcpServers}
        onNewAgentSkillsChange={setNewAgentSkills}
        onCreateAgent={handleCreateAgent}
        onCreateAgentOnEnter={handleCreateAgentOnEnter}
        onDraftAgentChange={handleDraftAgentChange}
        onSetMainAgent={handleSetMainAgent}
        onMoveDraftAgent={handleMoveDraftAgent}
        onRemoveDraftAgent={handleRemoveDraftAgent}
        onSave={handleSaveAgentSettings}
      />

      {quickEditAgentIndex !== null && quickEditAgentDraft && quickEditPopoverPosition && (
        <div
          className="agent-quick-popover-backdrop"
          role="presentation"
          onClick={handleCancelQuickEditAgent}
        >
          <section
            className="agent-quick-popover"
            ref={quickEditPopoverRef}
            role="dialog"
            aria-modal="true"
            aria-labelledby="agent-quick-edit-title"
            style={{
              top: `${quickEditPopoverPosition.top}px`,
              left: `${quickEditPopoverPosition.left}px`,
            }}
            onClick={(event) => event.stopPropagation()}
          >
            <fieldset
              disabled={isConversationBusy || isSavingSettings}
              style={{ display: "contents" }}
            >
              <header className="agent-quick-popover-header">
                <div className="agent-quick-popover-title-wrap">
                  <h3 id="agent-quick-edit-title" className="agent-quick-popover-title">
                    Agent Quick Edit
                  </h3>
                  <p className="agent-quick-popover-subtitle">
                    {agents[quickEditAgentIndex]?.name}
                  </p>
                </div>
                <button
                  className="agent-quick-popover-close"
                  type="button"
                  aria-label="에이전트 빠른 설정 닫기"
                  onClick={handleCancelQuickEditAgent}
                >
                  <span className="material-symbols-outlined" aria-hidden="true">
                    close
                  </span>
                </button>
              </header>

              <div className="agent-quick-popover-body">
                <label className="agent-quick-edit-field">
                  <span>이름</span>
                  <input
                    className="mode-settings-input"
                    type="text"
                    value={quickEditAgentDraft.name}
                    onChange={(event) => handleQuickEditAgentChange("name", event.target.value)}
                  />
                </label>
                <label className="agent-quick-edit-field">
                  <span>모델</span>
                  <ModelSelect
                    className="agent-quick-model-select"
                    value={quickEditAgentDraft.model}
                    ariaLabel="에이전트 quick edit 모델"
                    onChange={(value) => handleQuickEditAgentChange("model", value)}
                  />
                </label>
                <label className="agent-quick-edit-field">
                  <span>역할</span>
                  <select
                    className="mode-settings-select"
                    value={quickEditAgentDraft.role}
                    onChange={(event) =>
                      handleQuickEditAgentChange("role", event.target.value as AgentRole)
                    }
                  >
                    <option value="main">main</option>
                    <option value="sub">sub</option>
                  </select>
                </label>
                <label className="agent-quick-edit-toggle">
                  <input
                    type="checkbox"
                    checked={quickEditAgentDraft.active}
                    onChange={(event) => handleQuickEditAgentChange("active", event.target.checked)}
                  />
                  <span>활성 상태 유지</span>
                </label>
                {quickEditError && (
                  <p className="agent-quick-edit-error" role="alert">
                    {quickEditError}
                  </p>
                )}
              </div>

              <footer className="agent-quick-popover-footer">
                <button
                  className="settings-secondary-btn agent-quick-popover-btn"
                  type="button"
                  onClick={handleCancelQuickEditAgent}
                >
                  취소
                </button>
                <button
                  className="settings-primary-btn agent-quick-popover-btn"
                  type="button"
                  onClick={() => void handleSaveQuickEditAgent()}
                >
                  저장
                </button>
              </footer>
            </fieldset>
          </section>
        </div>
      )}
    </aside>
  );
}
