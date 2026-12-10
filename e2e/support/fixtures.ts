import { test as base, expect, type Page } from "@playwright/test"
import { Api, type User } from "./api"

export { expect }
export { unique } from "./api"
export type { Rec, User } from "./api"

interface TestFixtures {
  /** Signs the page in as `user` before the app loads, as a returning visitor. */
  signIn: (user: User) => Promise<void>
}

interface WorkerFixtures {
  api: Api
  designer: User
}

export const test = base.extend<TestFixtures, WorkerFixtures>({
  baseURL: async ({}, use) => {
    await use(process.env.E2E_URL)
  },

  api: [
    async ({}, use) => {
      await use(
        await Api.connect(process.env.E2E_URL!, process.env.E2E_ADMIN_EMAIL!, process.env.E2E_ADMIN_PASSWORD!),
      )
    },
    { scope: "worker" },
  ],

  designer: [
    async ({ api }, use) => {
      await use(await api.createUser("designer"))
    },
    { scope: "worker" },
  ],

  signIn: async ({ page }, use) => {
    await use(async (user) => {
      await page.addInitScript(
        (auth) => localStorage.setItem("pocketbase_auth", JSON.stringify(auth)),
        { token: user.token, record: user.record },
      )
    })
  },
})

/** The zoom level the frame viewer shows, e.g. 100 for "100%". */
export async function zoomPercent(page: Page) {
  const label = await page.getByRole("button", { name: /^Zoom \d+%/ }).getAttribute("aria-label")
  return Number(label!.match(/Zoom (\d+)%/)![1])
}

/** The frame's current pan offset, read from its transform. */
export async function framePan(page: Page) {
  const transform = await page.locator("[data-frame-transform]").evaluate((el) => (el as HTMLElement).style.transform)
  const [, x, y] = transform.match(/translate\((-?[\d.]+)px, (-?[\d.]+)px\)/)!
  return { x: Number(x), y: Number(y) }
}
