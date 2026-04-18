import { DurableObject } from "cloudflare:workers"
import puppeteer, { type Browser, type Page } from "@cloudflare/puppeteer"

export class BrowserSession extends DurableObject {
  private browser: Browser | undefined
  private page: Page | undefined

  private async setup() {
    if (!this.browser) {
      this.browser = await puppeteer.launch(this.env.BROWSER)
      let launchedAt = Date.now()

      this.browser.once("disconnected", () => {
        console.log(
          "browser disconnected after %d seconds",
          (Date.now() - launchedAt) / 1_000,
        )
        this.browser = undefined
        this.page = undefined
      })
    }

    if (!this.page) {
      this.page = await this.browser.newPage()
      this.page.once("close", () => {
        console.log("page closed")
        this.page = undefined
      })

      await this.page.goto("https://workers.cloudflare.com")
    }
  }

  private async cleanup() {
    await this.browser?.close()
  }

  async fetch() {
    await this.setup()

    let [server, client] = Object.values(new WebSocketPair())
    server.accept()
    server.addEventListener("message", async (event) => {
      try {
        let command = JSON.parse(event.data)
        await cdp.send(command.method, command.params)
      } catch (error) {
        // console.error("cdp error", error)
      }
    })
    server.addEventListener("close", async () => {
      await this.cleanup()
    })

    this.browser!.once("disconnected", () => {
      server.close()
    })

    let cdp = await this.page!.createCDPSession()
    cdp.on("Page.screencastFrame", (event) => {
      server.send(
        JSON.stringify({
          method: "Page.screencastFrame",
          params: event,
        }),
      )
    })

    await cdp.send("Page.startScreencast", {
      format: "jpeg",
      quality: 40,
      maxWidth: 900,
      maxHeight: 600,
    })

    return new Response(null, {
      status: 101,
      webSocket: client,
    })
  }
}

export default {
  async fetch(request, env) {
    let requestUrl = new URL(request.url)

    if (requestUrl.pathname === "/ws") {
      if (request.headers.get("Upgrade") === "websocket") {
        return await env.BROWSER_SESSION.getByName("default").fetch(request)
      }

      return new Response("Upgrade Required", { status: 426 })
    }

    return new Response("Not Found", { status: 404 })
  },
} satisfies ExportedHandler<Cloudflare.Env>
