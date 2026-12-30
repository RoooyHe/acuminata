// 内核薄壳的纯规则：配置怎么改、最快的节点怎么挑。起内核、测速走真实二进制，不在这里测。
import { describe, expect, it } from "vitest";
import { load as loadYaml } from "js-yaml";
import { buildConfig, fastestNode } from "./clash";

const SOURCE = `
mode: rule
mixed-port: 7890
external-controller: 0.0.0.0:9090
secret: airport-secret
allow-lan: true
tun:
  enable: true
proxies:
  - name: 香港
    type: ss
    server: 1.2.3.4
    port: 443
rules:
  - MATCH,PROXY
`;

const OPTS = { mixedPort: 1111, controllerPort: 2222, secret: "ours" };

describe("buildConfig", () => {
  it("把端口、控制器与模式换成我们自己的，机场的同名键不留", () => {
    const config = loadYaml(buildConfig(SOURCE, OPTS)) as any;
    expect(config.mode).toBe("global");
    expect(config["mixed-port"]).toBe(1111);
    expect(config["external-controller"]).toBe("127.0.0.1:2222");
    expect(config.secret).toBe("ours");
    expect(config["allow-lan"]).toBe(false);
    // 内核不接受重复键，所以机场原来那份必须整个丢掉。
    expect(config.tun).toBeUndefined();
    expect(config.rules).toEqual(["MATCH,PROXY"]);
    expect(config.proxies).toHaveLength(1);
  });

  it("不是 Clash 配置就报错，不产出配置", () => {
    expect(() => buildConfig("vmess://abcdef", OPTS)).toThrow(/Clash 配置/);
    expect(() => buildConfig("proxies: []", OPTS)).toThrow(/没有节点/);
  });
});

describe("fastestNode", () => {
  it("挑延迟最低的，测不通的不算", () => {
    expect(
      fastestNode([
        { name: "a", delay: 300 },
        { name: "b", delay: null },
        { name: "c", delay: 120 },
      ]),
    ).toBe("c");
  });

  it("全都不通就没有", () => {
    expect(fastestNode([{ name: "a", delay: null }])).toBeNull();
  });
});
