import React, { useState, useEffect } from "react";
import "./research.css";
const roles = {
  supervisor: "Supervisor",
  asst_supervisor: "Assistant Supervisor",
};
const permissions = {
  dashboard: "View R&D dashboard",
  upcoming: "View upcoming products",
  ingredients: "View ingredients and measurements",
  procedure: "View illustrated procedures",
  finish: "View final presentation",
  create: "Create new products",
  edit: "Edit recipes",
  trials: "Record production trials",
  photos: "Upload photos",
  cost: "View costing and profitability",
  approve: "Approve recipes",
  archive: "Archive products",
  print: "Print and download recipes",
};
const fields = {
  finish: "Final presentation",
  ingredients: "Ingredients and measurements (g)",
  procedure: "Illustrated procedure",
  cost: "Costing and profitability (₱)",
};
const timestamp = (value) =>
  new Date(value).toLocaleString("en-PH", { timeZone: "Asia/Manila" });
function Access({ list, save }) {
  const [settings, set] = useState(list.settings);
  const replace = (role, values) => set({ ...settings, [role]: values });
  return (
    <details>
      <summary>Manage access</summary>
      <p>Owner has full access. Dashboard access is required to open R&D.</p>
      <table>
        <thead>
          <tr>
            <th>Permission</th>
            {Object.entries(roles).map(([role, label]) => (
              <th key={role}>
                {label}
                <div>
                  <button
                    onClick={() => replace(role, Object.keys(permissions))}
                  >
                    All
                  </button>
                  <button onClick={() => replace(role, [])}>None</button>
                </div>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {Object.entries(permissions).map(([key, label]) => (
            <tr key={key}>
              <td>{label}</td>
              {Object.entries(roles).map(([role, name]) => {
                const selected = settings[role];
                return (
                  <td key={role}>
                    <input
                      type="checkbox"
                      aria-label={name + " " + label}
                      checked={selected.includes(key)}
                      onChange={(e) =>
                        replace(
                          role,
                          e.target.checked
                            ? [...selected, key]
                            : selected.filter((k) => k !== key),
                        )
                      }
                    />
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <button
        className="primary"
        onClick={() =>
          save("permissions", { settings, revision: list.revision })
        }
      >
        Save permissions
      </button>
      <button onClick={() => set(list.settings)}>Reset</button>
      <details>
        <summary>Permission history</summary>
        {list.history.map((entry) => (
          <details key={entry.revision}>
            <summary>
              {timestamp(entry.recorded)} ·{" "}
              {entry.actor ? "Owner" : "Initial settings"}
            </summary>
            {Object.entries(roles).map(([key, title]) => (
              <p key={key}>
                {title} —{" "}
                {entry.settings[key].map((k) => permissions[k]).join(", ") ||
                  "None"}
              </p>
            ))}
          </details>
        ))}
      </details>
    </details>
  );
}
async function compress(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(1, 1920 / Math.max(image.width, image.height));
  const canvas = document.createElement("canvas");
  canvas.width = image.width * scale;
  canvas.height = image.height * scale;
  canvas.getContext("2d").drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas.toDataURL("image/webp", 0.84);
}
export default function ResearchDevelopment({ supabase, role }) {
  const [list, setList] = useState(null);
  const [view, setView] = useState(null);
  const [editing, setEditing] = useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [images, setImages] = useState({});
  const can = (k) => role === "owner" || list?.rights?.includes(k);
  async function request(action, data = {}) {
    const response = await supabase.rpc("roma_rd_request", {
      p_action: action,
      p_role: role,
      p_data: data,
    });
    if (response.error) throw response.error;
    return response.data;
  }
  async function run(fn) {
    setBusy(true);
    setNotice("");
    try {
      await fn();
    } catch (error) {
      setNotice(error.message || "Could not complete request");
    } finally {
      setBusy(false);
    }
  }
  async function load() {
    const result = await request("list");
    setList(result);
    return result;
  }
  useEffect(() => {
    run(load);
  }, []);
  async function open(item, version = item.approved || item.version) {
    const data = await request("read", { id: item.id, version });
    setView({ item, version, ...data });
    setEditing(false);
    setImages({});
  }
  function save(action, payload) {
    return run(async () => {
      const data = { ...payload };
      if (data.file) {
        data.content = await compress(data.file);
        delete data.file;
      }
      const result = await request(action, data);
      setEditing(false);
      setView(null);
      setNotice("Saved. Refreshing…");
      const latest = await load();
      const item = latest.products.find(
        (p) => p.id === (action === "create" ? result : data.id),
      );
      if (item && action !== "archive")
        await open(
          item,
          action === "edit" || action === "create"
            ? item.version
            : data.version,
        );
      setNotice("Saved");
    });
  }
  const { item, version, recipe, events } = view || {};
  const ref = { id: item?.id, version };
  const current = item && version === item.version && !item.archived;
  const uploadSections = ["procedure", "finish", "trials"].filter(can);
  function back() {
    setView(null);
    setImages({});
    setEditing(false);
    setNotice("");
  }
  return (
    <section className="roma-rd">
      <h2>Research &amp; Development</h2>
      <div role="status">{busy ? "Working…" : notice}</div>
      <fieldset disabled={busy}>
        {!list && !busy && <button onClick={() => run(load)}>Retry</button>}
        {list && !view && (
          <>
            {role === "owner" && (
              <Access key={list.revision} list={list} save={save} />
            )}
            {can("create") && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save("create", {
                    name: new FormData(e.target).get("product"),
                  });
                }}
              >
                <input
                  name="product"
                  required
                  placeholder="New product name"
                  aria-label="New product name"
                />
                <button className="primary">Create draft</button>
              </form>
            )}
            <div className="products">
              {list.products.map((p) => (
                <button key={p.id} onClick={() => run(() => open(p))}>
                  <strong>{p.name}</strong>
                  {p.archived
                    ? "Archived"
                    : p.approved === p.version
                      ? "Approved"
                      : p.stage}{" "}
                  · v{p.version}
                  {p.approved && p.approved !== p.version
                    ? " · Approved v" + p.approved
                    : ""}
                </button>
              ))}
            </div>
            {!list.products.length && <p>No products available.</p>}
          </>
        )}
        {view && (
          <>
            <button onClick={back}>← Products</button>
            <h3>
              {recipe.name} · v{version} ·{" "}
              {item.archived
                ? "Archived"
                : item.approved === version
                  ? "Approved"
                  : recipe.stage}
            </h3>
            {!editing && (
              <>
                {can("upcoming") && (
                  <label>
                    Version{" "}
                    <select
                      value={version}
                      onChange={(e) => {
                        const next = Number(e.target.value);
                        run(() => open(item, next));
                      }}
                    >
                      {Array.from({ length: item.version }, (_, i) => (
                        <option key={i} value={i + 1}>
                          v{i + 1} {i + 1 === item.approved ? "Approved" : ""}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {current && can("edit") && (
                  <button onClick={() => setEditing(true)}>
                    Edit as new version
                  </button>
                )}
                {can("print") && (
                  <button onClick={() => window.print()}>
                    Print / Save PDF
                  </button>
                )}
                {Object.entries(fields)
                  .filter(([key]) => can(key))
                  .map(([key, label]) => (
                    <article key={key}>
                      <h4>{label}</h4>
                      <p>{recipe[key] || "Pending confirmation"}</p>
                    </article>
                  ))}
                {view.images.map(({ id, section }, i) => (
                  <div key={id}>
                    {images[id] ? (
                      <>
                        <img
                          src={images[id]}
                          alt={section}
                          onClick={(e) => e.target.requestFullscreen?.()}
                        />
                        {can("print") && (
                          <a
                            download={
                              section + (section === "guide" ? ".png" : ".webp")
                            }
                            href={images[id]}
                          >
                            Download image
                          </a>
                        )}
                      </>
                    ) : (
                      <button
                        onClick={() =>
                          run(async () =>
                            setImages({
                              ...images,
                              [id]: await request("image", {
                                ...ref,
                                image: id,
                              }),
                            }),
                          )
                        }
                      >
                        Open {section} image {i + 1}
                      </button>
                    )}
                  </div>
                ))}
                {current && can("photos") && uploadSections.length > 0 && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      const form = new FormData(e.target);
                      save("photos", {
                        ...ref,
                        file: form.get("file"),
                        section: form.get("section"),
                      });
                    }}
                  >
                    <select name="section" aria-label="Photo type">
                      {uploadSections.map((k) => (
                        <option key={k} value={k}>
                          {fields[k] || "Trial"}
                        </option>
                      ))}
                    </select>
                    <input required name="file" type="file" accept="image/*" />
                    <button>Upload photo</button>
                  </form>
                )}
                {can("trials") && (
                  <article>
                    <h4>Production trials</h4>
                    {events
                      .filter((e) => e.action === "trials")
                      .map((e) => (
                        <p key={e.id}>
                          {timestamp(e.recorded)} — {e.notes}
                        </p>
                      ))}
                    {current && (
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          save("trials", {
                            ...ref,
                            notes: new FormData(e.target).get("notes"),
                          });
                        }}
                      >
                        <textarea
                          name="notes"
                          required
                          aria-label="Trial notes"
                          placeholder="Batch code, baker, variable tested, actual measurements, yield, observations and next action"
                        />
                        <button>Record trial</button>
                      </form>
                    )}
                  </article>
                )}
                {current && can("approve") && item.approved !== version && (
                  <button
                    className="primary"
                    onClick={() =>
                      window.confirm(
                        "Approve this version for the production manual?",
                      ) && save("approve", ref)
                    }
                  >
                    Approve v{version}
                  </button>
                )}
                {can("archive") && version === item.version && (
                  <button
                    onClick={() =>
                      save("archive", { ...ref, archived: item.archived })
                    }
                  >
                    {item.archived ? "Restore" : "Archive"}
                  </button>
                )}
              </>
            )}
            {editing && (
              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  save("edit", {
                    ...ref,
                    recipe: Object.fromEntries(new FormData(e.target)),
                  });
                }}
              >
                <label>
                  Product name
                  <input required name="name" defaultValue={recipe.name} />
                </label>
                <label>
                  Stage
                  <select
                    name="stage"
                    defaultValue={
                      item.approved === version ? "Formulation" : recipe.stage
                    }
                  >
                    {[
                      "Concept",
                      "Formulation",
                      "Awaiting standardization",
                      "Kitchen trial",
                      "Ready for review",
                    ].map((v) => (
                      <option key={v}>{v}</option>
                    ))}
                  </select>
                </label>
                {Object.entries(fields)
                  .filter(([key]) => can(key))
                  .map(([key, title]) => (
                    <label key={key}>
                      {title}
                      <textarea name={key} defaultValue={recipe[key]} />
                    </label>
                  ))}
                <p>Photos and trials stay with their original version.</p>
                <button className="primary">Save new version</button>
                <button type="button" onClick={() => setEditing(false)}>
                  Cancel
                </button>
              </form>
            )}
          </>
        )}
      </fieldset>
    </section>
  );
}
