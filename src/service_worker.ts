import Browser from "webextension-polyfill";
import { getLocalSettings, getSyncSettings } from "./utils";
import { _obsidianRequest, _getUrlMentions } from "./utils/private_requests";
import {
  BackgroundRequest,
  LogEntry,
  ExtensionLocalSettings,
  ObsidianResponse,
  ObsidianResponseError,
  ExtensionSyncSettings,
} from "./types";
import { MaximumErrorLogLength } from "./constants";

const logEntries: LogEntry[] = [];

function log(errorLogItem: Partial<LogEntry>): number {
  console[errorLogItem.level ?? "log"](
    errorLogItem.message ?? "",
    errorLogItem.data
  );

  if (
    logEntries.push({
      date: new Date().toISOString(),
      level: errorLogItem.level ?? "log",
      message: errorLogItem.message ?? "",
      data: errorLogItem.data ?? null,
      stack: errorLogItem.stack ?? null,
    }) > MaximumErrorLogLength
  ) {
    logEntries.shift();
  }

  return logEntries.length;
}

function injectScript(tabId: number, func: () => void) {
  Browser.scripting
    .executeScript({
      target: { tabId },
      files: ["js/vendor.js", "js/popup.js"],
    })
    .then(() => {
      Browser.scripting.executeScript({
        target: {
          tabId,
        },
        func,
      });
    });
}

Browser.tabs.onUpdated.addListener(async (tabId, changeInfo, tab) => {
  const settings: ExtensionLocalSettings = await getLocalSettings(
    Browser.storage.local
  );
  const syncSettings: ExtensionSyncSettings = await getSyncSettings(
    Browser.storage.sync
  );
  const url = tab.url;

  if (
    !settings ||
    !settings.url ||
    !settings.apiKey ||
    !syncSettings.searchMatch.backgroundEnabled ||
    !url ||
    changeInfo.status !== "loading"
  ) {
    return;
  }

  try {
    const mentions = await _getUrlMentions(settings.url, settings.apiKey, url);

    if (mentions.count > 0) {
      Browser.action.setBadgeText({
        text: `${mentions.count}`,
        tabId,
      });
      Browser.action.setTitle({
        title: `${mentions.count} mentions`,
        tabId,
      });
    } else {
      Browser.action.setBadgeText({
        text: "",
        tabId,
      });
      Browser.action.setTitle({
        title: "",
        tabId,
      });
    }

    if (mentions.direct.length > 0) {
      Browser.action.setBadgeBackgroundColor({
        color: "#A68B36",
        tabId,
      });
    } else if (mentions.mentions.length > 0) {
      Browser.action.setBadgeBackgroundColor({
        color: "#3D7D98",
        tabId,
      });
    }

    if (
      syncSettings.searchMatch.autoOpen === "direct-message" &&
      mentions.direct.length > 0 &&
      mentions.direct.filter((match) => match.meta.frontmatter["web-message"])
        .length > 0
    ) {
      injectScript(tabId, () => window.ObsidianWeb.showPopUpMessage());
    } else if (
      syncSettings.searchMatch.autoOpen === "direct" &&
      mentions.direct.length > 0
    ) {
      injectScript(tabId, () => window.ObsidianWeb.showPopUpMessage());
    } else if (
      syncSettings.searchMatch.autoOpen === "mention" &&
      mentions.count > 0 // Any direct or mention is sufficient
    ) {
      injectScript(tabId, () => window.ObsidianWeb.showPopUpMessage());
    } else if (syncSettings.searchMatch.hoverEnabled) {
      injectScript(tabId, () => {});
    }

    console.log("Processing pageview");
    for (const mention of mentions.direct) {
      console.log("Looking at direct mentions");
      if (typeof mention.meta.frontmatter["web-badge-color"] === "string") {
        Browser.action.setBadgeBackgroundColor({
          color: mention.meta.frontmatter["web-badge-color"],
          tabId,
        });
      }
      if (typeof mention.meta.frontmatter["web-badge-message"] === "string") {
        Browser.action.setBadgeText({
          text: mention.meta.frontmatter["web-badge-message"],
          tabId,
        });
        Browser.action.setTitle({
          title: mention.meta.frontmatter["web-badge-message"],
          tabId,
        });
      }
    }
  } catch (e) {
    Browser.action.setBadgeBackgroundColor({
      color: "#FF0000",
      tabId,
    });
    Browser.action.setBadgeText({
      text: "ERR",
      tabId,
    });
    Browser.action.setTitle({
      title: `ERR: ${e}`,
      tabId,
    });
    log(e as Error);
    console.error(e);
  }
});

Browser.action.onClicked.addListener((tab) => {
  if (tab.id) {
    injectScript(tab.id, () => {
      window.ObsidianWeb.togglePopUp();
    });
  } else {
    console.error("No tab ID found when attempting to inject into tab", tab);
  }
});

async function handleObsidianRequestResponse(
  response: Response,
  requestLogData: Record<string, any>
): Promise<ObsidianResponse | ObsidianResponseError> {
  const result: Partial<ObsidianResponse> = {
    status: response.status,
  };

  result.headers = {};
  for (const [name, value] of response.headers.entries()) {
    result.headers[name] = value;
  }

  try {
    const text = await response.text();
    let jsonData;
    result.ok = true;
    try {
      jsonData = JSON.parse(text);
      result.data = jsonData;
    } catch (e) {}
    log({
      message: `${requestLogData.type} response parsed`,
      data: {
        request: requestLogData,
        response: { status: response.status, json: jsonData, text },
      },
    });
    return result as ObsidianResponse;
  } catch (error) {
    log({
      message: `${requestLogData.type} request failed to parse`,
      data: {
        request: requestLogData,
        response: { status: response.status },
        error,
      },
    });
    return {
      ok: false,
      error: (error as Error).toString(),
    } as ObsidianResponseError;
  }
}

Browser.runtime.onMessage.addListener(((
  message: BackgroundRequest,
  sender: unknown
): Promise<unknown> => {
  log({
    message: `Incoming ${message.type} background request`,
    data: {
      sender,
      message,
    },
  });

  switch (message.type) {
    case "check-has-host-permission":
      return Browser.permissions
        .contains({ origins: [message.url] })
        .then((result) => {
          log({ message: "check-has-host-permission result", data: result });
          return result;
        });

    case "request-host-permission":
      return Browser.permissions
        .request({ origins: [message.url] })
        .then((result) => {
          log({ message: "request-host-permission result", data: result });
          return result;
        });

    case "check-keyboard-shortcut":
      return Browser.commands.getAll().then((commands) => {
        for (const command of commands) {
          if (command.name === "_execute_action") {
            log({
              message: "check-keyboard-shortcut result",
              data: command.shortcut,
            });
            return command.shortcut;
          }
        }
        return undefined;
      });

    case "obsidian-request-verify":
      return _obsidianRequest(
        message.request.url,
        message.request.apiKey,
        "/",
        message.request.options
      )
        .then((response) =>
          handleObsidianRequestResponse(response, {
            type: "obsidian-request-verify",
            url: message.request.url,
            apiKey: message.request.apiKey,
            options: message.request.options,
          })
        )
        .catch((e) => {
          log({
            message: "obsidian-request-verify request failed",
            data: {
              request: {
                url: message.request.url,
                apiKey: message.request.apiKey,
                options: message.request.options,
              },
              error: e,
            },
          });
          return { ok: false, error: e.toString() } as ObsidianResponseError;
        });

    case "obsidian-request":
      return getLocalSettings(Browser.storage.local).then((settings) =>
        _obsidianRequest(
          settings.url,
          settings.apiKey,
          message.request.path,
          message.request.options
        )
          .then((response) =>
            handleObsidianRequestResponse(response, {
              type: "obsidian-request",
              path: message.request.path,
              options: message.request.options,
            })
          )
          .catch((e) => {
            log({
              message: "obsidian-request request failed",
              data: {
                request: {
                  path: message.request.path,
                  options: message.request.options,
                },
                error: e,
              },
            });
            return {
              ok: false,
              error: e.toString(),
            } as ObsidianResponseError;
          })
      );

    case "background-error-log":
      return Promise.resolve(logEntries);

    default:
      return Promise.resolve(undefined);
  }
}) as Parameters<typeof Browser.runtime.onMessage.addListener>[0]);
