/// <reference path="../pb_data/types.d.ts" />
/**
 * Rework oauth_sessions for the plugin sign-in relay in pb_hooks/plugin_auth.pb.js.
 *
 * Before: anyone could create, view and (once signed in) fill a session, and
 * the session id in the /oauth/start link was the only secret. Sending a
 * colleague that link could hand their PocketBase token to the sender.
 *
 * Now the collection is superuser-only and is reached through custom routes:
 * - the plugin keeps a random secret and stores only its SHA-256 here;
 * - `code` is a short confirmation code shown in both the plugin and the web
 *   page, so people can check they're approving their own sign-in;
 * - `user` is set when someone approves; the plugin then claims a fresh auth
 *   token with its secret. No token is ever stored.
 */
migrate(
  (app) => {
    // Old rows can hold raw JWTs.
    app.db().newQuery("DELETE FROM oauth_sessions").execute()

    const col = app.findCollectionByNameOrId("oauth_sessions")
    col.listRule = null
    col.viewRule = null
    col.createRule = null
    col.updateRule = null
    col.deleteRule = null

    col.fields.removeByName("token")
    col.fields.add(
      new TextField({
        id: "txt_oauth_sessions_secret_hash",
        name: "secret_hash",
        required: true,
        hidden: true,
        max: 64,
        help: "SHA-256 of the secret the plugin keeps; needed to claim the sign-in",
      }),
    )
    col.fields.add(
      new TextField({
        id: "txt_oauth_sessions_code",
        name: "code",
        required: true,
        max: 16,
        help: "Confirmation code shown in the plugin and on the approval page",
      }),
    )
    col.fields.add(
      new RelationField({
        id: "rel_oauth_sessions_user",
        name: "user",
        collectionId: "_pb_users_auth_",
        maxSelect: 1,
        cascadeDelete: true,
        help: "Set when a signed-in user approves the session",
      }),
    )
    if (!col.fields.getByName("created")) {
      col.fields.add(
        new AutodateField({
          id: "autodate_oauth_sessions_created",
          name: "created",
          onCreate: true,
          onUpdate: false,
        }),
      )
    }
    app.save(col)
  },
  (app) => {
    app.db().newQuery("DELETE FROM oauth_sessions").execute()

    const col = app.findCollectionByNameOrId("oauth_sessions")
    col.viewRule = ""
    col.createRule = ""
    col.updateRule = '@request.auth.id != ""'
    col.deleteRule = ""
    col.fields.removeByName("secret_hash")
    col.fields.removeByName("code")
    col.fields.removeByName("user")
    col.fields.add(
      new TextField({
        id: "txt_oauth_sessions_token",
        name: "token",
        max: 4096,
      }),
    )
    app.save(col)
  },
)
