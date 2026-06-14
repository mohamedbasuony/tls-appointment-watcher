import test from "node:test";
import assert from "node:assert/strict";
import {
  closeStrayBlankPages,
  getOrCreatePage,
  isBlankBrowserPage
} from "../src/browser.js";

function createPage(url) {
  return {
    closed: false,
    url() {
      return url;
    },
    async close() {
      this.closed = true;
    }
  };
}

test("blank-page detection excludes real TLS pages", () => {
  assert.equal(isBlankBrowserPage(createPage("about:blank")), true);
  assert.equal(isBlankBrowserPage(createPage("chrome://newtab/")), true);
  assert.equal(
    isBlankBrowserPage(createPage("https://centre.tlscontact.com/en-us/login")),
    false
  );
});

test("getOrCreatePage reuses a nonblank page and closes blank extras", async () => {
  const blankOne = createPage("about:blank");
  const appointment = createPage(
    "https://centre.tlscontact.com/workflow/appointment-booking/centre/100000"
  );
  const blankTwo = createPage("chrome://newtab/");
  const context = {
    pages() {
      return [blankOne, appointment, blankTwo];
    },
    async newPage() {
      throw new Error("newPage should not be called");
    }
  };

  const primary = await getOrCreatePage(context);

  assert.equal(primary, appointment);
  assert.equal(blankOne.closed, true);
  assert.equal(blankTwo.closed, true);
  assert.equal(appointment.closed, false);
});

test("blank cleanup never closes the primary page", async () => {
  const primary = createPage("about:blank");
  const extra = createPage("about:blank");
  const context = {
    pages() {
      return [primary, extra];
    }
  };

  const closed = await closeStrayBlankPages(context, primary);

  assert.deepEqual(closed, ["about:blank"]);
  assert.equal(primary.closed, false);
  assert.equal(extra.closed, true);
});
