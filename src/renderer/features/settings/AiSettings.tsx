import { useState } from "react";
import { SettingsCard } from "./SettingsCard";
import * as S from "../../styles";
import { Input } from "../../components/ui/input";
import { Button } from "../../components/ui/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "../../components/ui/select";
import { api, useAiConfig, invalidateQueries } from "../../api";
import { useUi } from "../../store";

export function AiSettings({ hidden }: { hidden: boolean }) {
  const { data: aiConfig } = useAiConfig();
  const [providerDraft, setProvider] = useState<string>();
  const [endpointDraft, setEndpoint] = useState<string>();
  const [keyDraft, setApiKey] = useState<string>();
  const [modelDraft, setModel] = useState<string>();
  const provider = providerDraft ?? aiConfig?.provider ?? "ollama";
  const endpoint = endpointDraft ?? aiConfig?.endpoint ?? "http://127.0.0.1:11434";
  const apiKey = keyDraft ?? aiConfig?.apiKey ?? "";
  const model = modelDraft ?? aiConfig?.model ?? "qwen2.5:7b";
  const notify = useUi((s) => s.notify);
  return (
    <>
      <SettingsCard topic="model" hidden={hidden}>
        <div className="grid grid-cols-2 gap-3">
          <label className={S.settingsField}>
            服务商
            <Select value={provider} onValueChange={setProvider}>
              <SelectTrigger id="inputAiProvider" className="w-full" aria-label="服务商">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="ollama">Ollama</SelectItem>
                <SelectItem value="openai">OpenAI</SelectItem>
                <SelectItem value="anthropic">Anthropic</SelectItem>
              </SelectContent>
            </Select>
          </label>
          <label className={S.settingsField}>
            服务地址
            <Input
              type="text"
              id="inputAiEndpoint"

              value={endpoint}
              onChange={(event) => setEndpoint(event.target.value)}
              placeholder="http://127.0.0.1:11434"
            />
          </label>
          <label className={S.settingsField}>
            API Key（可选）
            <Input
              type="password"
              id="inputAiApiKey"

              value={apiKey}
              onChange={(event) => setApiKey(event.target.value)}
              placeholder="API Key (可选)"
            />
          </label>
          <label className={S.settingsField}>
            模型名称
            <Input
              type="text"
              id="inputAiModel"

              value={model}
              onChange={(event) => setModel(event.target.value)}
              placeholder="qwen2.5:7b"
            />
          </label>
          <Button
            variant="outline"
            className="justify-self-start"
            id="btnSaveAiConfig"
            onClick={async () => {
              await api.setAiConfig({ provider, endpoint, apiKey, model });
              setEndpoint(undefined);
              invalidateQueries([["aiConfig"], ["metadata"]]);
              notify("AI 配置已保存");
            }}
          >
            保存配置
          </Button>
        </div>
      </SettingsCard>
    </>
  );
}
