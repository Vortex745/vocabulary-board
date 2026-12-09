package test

import (
	"bytes"
	"encoding/base64"
	"errors"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"vocabulary-board/desktop/internal/config"
	"vocabulary-board/desktop/internal/crypto"
	"vocabulary-board/desktop/internal/model"
	"vocabulary-board/desktop/internal/repo"
	"vocabulary-board/desktop/internal/service"
)

type phase2Harness struct {
	cfg      *config.Config
	store    *repo.Store
	session  *crypto.VaultSession
	catRepo  *repo.CategoryRepo
	tagRepo  *repo.TagRepo
	prmRepo  *repo.PromptRepo
	setRepo  *repo.SettingsRepo
	vltRepo  *repo.VaultRepo
	catSvc   *service.CategoryService
	tagSvc   *service.TagService
	prmSvc   *service.PromptService
	setSvc   *service.SettingsService
	vaultSvc *service.VaultService
	host     *spyDesktopHost
}

func newPhase2Harness(t *testing.T) *phase2Harness {
	t.Helper()
	dataDir := t.TempDir()
	cfg := &config.Config{
		DataDir: dataDir,
		DBPath:  filepath.Join(dataDir, config.DBFileName),
	}

	store, err := repo.Open(cfg.DBPath)
	if err != nil {
		t.Fatalf("open sqlite store: %v", err)
	}
	t.Cleanup(func() {
		if closeErr := store.Close(); closeErr != nil {
			t.Errorf("close sqlite store: %v", closeErr)
		}
	})

	session, err := crypto.NewVaultSession()
	if err != nil {
		t.Fatalf("new vault session: %v", err)
	}

	host := &spyDesktopHost{}
	catRepo := repo.NewCategoryRepo(store)
	tagRepo := repo.NewTagRepo(store)
	prmRepo := repo.NewPromptRepo(store)
	setRepo := repo.NewSettingsRepo(store)
	vltRepo := repo.NewVaultRepo(store)

	setSvc := service.NewSettingsService(cfg, setRepo, host)
	catSvc := service.NewCategoryService(catRepo, session)
	tagSvc := service.NewTagService(tagRepo, prmRepo, session)
	prmSvc := service.NewPromptService(prmRepo, catRepo, tagRepo, setSvc, session, host)
	vaultSvc := service.NewVaultService(vltRepo, session, host)

	return &phase2Harness{
		cfg:      cfg,
		store:    store,
		session:  session,
		catRepo:  catRepo,
		tagRepo:  tagRepo,
		prmRepo:  prmRepo,
		setRepo:  setRepo,
		vltRepo:  vltRepo,
		catSvc:   catSvc,
		tagSvc:   tagSvc,
		prmSvc:   prmSvc,
		setSvc:   setSvc,
		vaultSvc: vaultSvc,
		host:     host,
	}
}

func TestCryptoCipherAndSessionWithDEK(t *testing.T) {
	emptyRand, err := crypto.GenerateRandomBytes(0)
	if err != nil || len(emptyRand) != 0 {
		t.Fatalf("expected empty random slice for n=0, got %v (%v)", emptyRand, err)
	}
	if _, err := crypto.GenerateRandomBytes(-1); err == nil {
		t.Fatal("expected error for negative random byte count")
	}

	key, err := crypto.GenerateRandomBytes(crypto.DEKSize)
	if err != nil {
		t.Fatalf("generate key: %v", err)
	}
	otherKey, err := crypto.GenerateRandomBytes(crypto.DEKSize)
	if err != nil {
		t.Fatalf("generate other key: %v", err)
	}

	plain := []byte("sensitive prompt payload")
	ct1, nonce1, err := crypto.Seal(key, plain)
	if err != nil {
		t.Fatalf("seal 1: %v", err)
	}
	ct2, nonce2, err := crypto.Seal(key, plain)
	if err != nil {
		t.Fatalf("seal 2: %v", err)
	}
	if len(nonce1) != crypto.NonceSize || len(nonce2) != crypto.NonceSize {
		t.Fatalf("expected 12-byte nonces, got %d and %d", len(nonce1), len(nonce2))
	}
	if bytes.Equal(nonce1, nonce2) || bytes.Equal(ct1, ct2) {
		t.Fatal("expected fresh random nonce and distinct ciphertext per Seal")
	}

	opened, err := crypto.Open(key, ct1, nonce1)
	if err != nil || !bytes.Equal(opened, plain) {
		t.Fatalf("open failed: got %q (%v)", opened, err)
	}
	if _, err := crypto.Open(otherKey, ct1, nonce1); err == nil {
		t.Fatal("expected Open with wrong key to fail")
	}

	tampered := append([]byte(nil), ct1...)
	tampered[0] ^= 0xff
	if _, err := crypto.Open(key, tampered, nonce1); err == nil {
		t.Fatal("expected Open with tampered ciphertext to fail")
	}
	if _, err := crypto.Open(key[:16], ct1, nonce1); err == nil {
		t.Fatal("expected Open with invalid key length to fail")
	}
	if _, err := crypto.Open(key, ct1, []byte("short")); err == nil {
		t.Fatal("expected Open with short nonce to fail without panic")
	}

	wantPayload := model.VaultPromptPayload{
		Title:   "Vault Secret",
		Content: "API key {{token}}",
		Tags:    []string{"prod", "auth"},
	}
	jsonCT, jsonNonce, err := crypto.SealJSON(key, wantPayload)
	if err != nil {
		t.Fatalf("SealJSON: %v", err)
	}
	var gotPayload model.VaultPromptPayload
	if err := crypto.OpenJSON(key, jsonCT, jsonNonce, &gotPayload); err != nil {
		t.Fatalf("OpenJSON: %v", err)
	}
	if gotPayload.Title != wantPayload.Title || gotPayload.Content != wantPayload.Content ||
		!slices.Equal(gotPayload.Tags, wantPayload.Tags) {
		t.Fatalf("OpenJSON mismatch: got %+v, want %+v", gotPayload, wantPayload)
	}

	b64, strNonce, err := crypto.SealStringBase64(key, "Private Category")
	if err != nil {
		t.Fatalf("SealStringBase64: %v", err)
	}
	if _, err := base64.StdEncoding.DecodeString(b64); err != nil {
		t.Fatalf("expected valid Base64 ciphertext, got %q: %v", b64, err)
	}
	gotStr, err := crypto.OpenStringBase64(key, b64, strNonce)
	if err != nil || gotStr != "Private Category" {
		t.Fatalf("OpenStringBase64 mismatch: got %q (%v)", gotStr, err)
	}

	buf := []byte{1, 2, 3, 4}
	crypto.ZeroBytes(buf)
	if !bytes.Equal(buf, []byte{0, 0, 0, 0}) {
		t.Fatalf("expected ZeroBytes to clear slice, got %v", buf)
	}
	crypto.ZeroBytes(nil)

	session, err := crypto.NewVaultSession()
	if err != nil {
		t.Fatalf("new vault session: %v", err)
	}

	if err := session.WithDEK("any", func(_ []byte) error { return nil }); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked when locked, got %v", err)
	}

	token, err := session.IssueSessionToken(key)
	if err != nil {
		t.Fatalf("IssueSessionToken: %v", err)
	}
	if err := session.WithDEK("bad.jwt.token", func(_ []byte) error { return nil }); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken for invalid JWT, got %v", err)
	}

	if err := session.WithDEK(token, func(dek []byte) error {
		if !bytes.Equal(dek, key) {
			t.Fatalf("expected DEK copy to match key")
		}
		for i := range dek {
			dek[i] ^= 0xaa
		}
		return nil
	}); err != nil {
		t.Fatalf("WithDEK 1: %v", err)
	}
	if err := session.WithDEK(token, func(dek []byte) error {
		if !bytes.Equal(dek, key) {
			t.Fatalf("expected stored DEK to remain intact after caller mutated copy")
		}
		session.Lock()
		return nil
	}); err != nil {
		t.Fatalf("WithDEK 2: %v", err)
	}
	if err := session.WithDEK(token, func(_ []byte) error { return nil }); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked after Lock(), got %v", err)
	}
}

func TestVaultLifecycleAuthChangePasswordAndResetAndWipe(t *testing.T) {
	h := newPhase2Harness(t)
	ctx := t.Context()

	st, err := h.vaultSvc.Status(ctx)
	if err != nil {
		t.Fatalf("initial status: %v", err)
	}
	if st.Initialized || st.Unlocked {
		t.Fatalf("expected uninitialized+locked status, got %+v", st)
	}
	if _, err := h.vaultSvc.Unlock(ctx, "anything"); !errors.Is(err, model.ErrVaultNotInitialized) {
		t.Fatalf("expected ErrVaultNotInitialized before setup, got %v", err)
	}
	if err := h.vaultSvc.ChangePassword(ctx, "oldpass", "newpass", ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on ChangePassword when locked, got %v", err)
	}

	for _, short := range []string{"", "   ", " 12 ", "abc"} {
		if _, err := h.vaultSvc.Setup(ctx, short); !errors.Is(err, model.ErrValidation) {
			t.Fatalf("expected ErrValidation for short password %q, got %v", short, err)
		}
	}
	auth1, err := h.vaultSvc.Setup(ctx, "alpha-1234")
	if err != nil {
		t.Fatalf("setup vault: %v", err)
	}
	if auth1.Token == "" {
		t.Fatal("expected non-empty JWT from Setup")
	}
	if _, err := h.vaultSvc.Setup(ctx, "beta-5678"); !errors.Is(err, model.ErrVaultAlreadyInitialized) {
		t.Fatalf("expected ErrVaultAlreadyInitialized on second Setup, got %v", err)
	}

	st, err = h.vaultSvc.Status(ctx)
	if err != nil || !st.Initialized || !st.Unlocked {
		t.Fatalf("expected initialized+unlocked status, got %+v (%v)", st, err)
	}

	pubCat, err := h.catSvc.Create(ctx, model.SpacePublic, "Public Cat", "")
	if err != nil {
		t.Fatalf("create public cat: %v", err)
	}
	pubActive, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &pubCat.ID,
		Title:      "Public Active",
		Content:    "Public body",
	}, "")
	if err != nil {
		t.Fatalf("create public active: %v", err)
	}
	pubTrashed, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Public Trashed",
		Content: "Public old",
	}, "")
	if err != nil {
		t.Fatalf("create public trashed: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, pubTrashed.ID, ""); err != nil {
		t.Fatalf("soft delete public trashed: %v", err)
	}

	vaultCat, err := h.catSvc.Create(ctx, model.SpaceVault, "Secret Credentials", auth1.Token)
	if err != nil {
		t.Fatalf("create vault category: %v", err)
	}
	vaultPrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpaceVault,
		CategoryID: &vaultCat.ID,
		Title:      "Production Root Key",
		Content:    "export SECRET={{root_secret}}",
		Tags:       []string{"Prod", "Security"},
	}, auth1.Token)
	if err != nil {
		t.Fatalf("create vault prompt: %v", err)
	}

	if err := h.vaultSvc.Lock(ctx); err != nil {
		t.Fatalf("lock vault: %v", err)
	}
	if h.host.vaultLockedCount != 1 {
		t.Fatalf("expected host lock notification = 1, got %d", h.host.vaultLockedCount)
	}
	st, err = h.vaultSvc.Status(ctx)
	if err != nil || !st.Initialized || st.Unlocked {
		t.Fatalf("expected initialized+locked status after Lock, got %+v (%v)", st, err)
	}
	if _, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault}, auth1.Token); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked with old token while locked, got %v", err)
	}
	if _, err := h.catSvc.List(ctx, model.SpaceVault, auth1.Token); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on CategoryService.List while locked, got %v", err)
	}
	if _, err := h.vaultSvc.Unlock(ctx, "wrong-password"); !errors.Is(err, model.ErrInvalidPassword) {
		t.Fatalf("expected ErrInvalidPassword for wrong password, got %v", err)
	}
	if h.session.IsUnlocked() {
		t.Fatal("session must remain locked after wrong password")
	}

	auth2, err := h.vaultSvc.Unlock(ctx, "alpha-1234")
	if err != nil {
		t.Fatalf("unlock with valid password: %v", err)
	}
	if _, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault}, auth1.Token); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected pre-lock JWT to be rejected with ErrInvalidToken after re-unlock, got %v", err)
	}

	if err := h.vaultSvc.ChangePassword(ctx, "alpha-1234", "omega-9876", auth1.Token); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken for stale token on ChangePassword, got %v", err)
	}
	if err := h.vaultSvc.ChangePassword(ctx, "alpha-1234", "  x ", auth2.Token); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation for short new password, got %v", err)
	}
	if err := h.vaultSvc.ChangePassword(ctx, "wrong-old", "omega-9876", auth2.Token); !errors.Is(err, model.ErrInvalidPassword) {
		t.Fatalf("expected ErrInvalidPassword for wrong old password, got %v", err)
	}
	if err := h.vaultSvc.ChangePassword(ctx, "alpha-1234", "omega-9876", auth2.Token); err != nil {
		t.Fatalf("ChangePassword failed: %v", err)
	}

	listedAfterChange, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault}, auth2.Token)
	if err != nil || len(listedAfterChange) != 1 || listedAfterChange[0].ID != vaultPrompt.ID || listedAfterChange[0].Content != vaultPrompt.Content {
		t.Fatalf("expected pre-existing vault prompt readable after ChangePassword, got %+v (%v)", listedAfterChange, err)
	}

	if err := h.vaultSvc.Lock(ctx); err != nil {
		t.Fatalf("lock after ChangePassword: %v", err)
	}
	if _, err := h.vaultSvc.Unlock(ctx, "alpha-1234"); !errors.Is(err, model.ErrInvalidPassword) {
		t.Fatalf("expected old password rejected after ChangePassword, got %v", err)
	}
	auth3, err := h.vaultSvc.Unlock(ctx, "omega-9876")
	if err != nil {
		t.Fatalf("unlock with new password: %v", err)
	}
	catsAfterUnlock, err := h.catSvc.List(ctx, model.SpaceVault, auth3.Token)
	if err != nil || len(catsAfterUnlock) != 1 || catsAfterUnlock[0].Name != "Secret Credentials" {
		t.Fatalf("expected pre-existing vault category decrypted after password change, got %+v (%v)", catsAfterUnlock, err)
	}
	promptsAfterUnlock, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault}, auth3.Token)
	if err != nil || len(promptsAfterUnlock) != 1 || promptsAfterUnlock[0].Title != "Production Root Key" {
		t.Fatalf("expected pre-existing vault prompt decrypted after password change, got %+v (%v)", promptsAfterUnlock, err)
	}

	for _, badPhrase := range []string{"", "reset", "RESET ", "wipe"} {
		if err := h.vaultSvc.ResetAndWipe(ctx, badPhrase); !errors.Is(err, model.ErrInvalidConfirmPhrase) {
			t.Fatalf("expected ErrInvalidConfirmPhrase for %q, got %v", badPhrase, err)
		}
	}
	if err := h.vaultSvc.ResetAndWipe(ctx, "RESET"); err != nil {
		t.Fatalf("ResetAndWipe failed: %v", err)
	}

	st, err = h.vaultSvc.Status(ctx)
	if err != nil || st.Initialized || st.Unlocked {
		t.Fatalf("expected uninitialized+locked status after ResetAndWipe, got %+v (%v)", st, err)
	}
	if h.host.vaultLockedCount != 3 {
		t.Fatalf("expected NotifyVaultLocked count=3 after 2 locks + ResetAndWipe, got %d", h.host.vaultLockedCount)
	}
	if _, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault}, auth3.Token); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked after ResetAndWipe, got %v", err)
	}

	var metaCount, vaultPromptCount, vaultCatCount int
	if err := h.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM vault_meta`).Scan(&metaCount); err != nil {
		t.Fatalf("count vault_meta: %v", err)
	}
	if err := h.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM prompts WHERE space = 'vault'`).Scan(&vaultPromptCount); err != nil {
		t.Fatalf("count vault prompts: %v", err)
	}
	if err := h.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM categories WHERE space = 'vault'`).Scan(&vaultCatCount); err != nil {
		t.Fatalf("count vault categories: %v", err)
	}
	if metaCount != 0 || vaultPromptCount != 0 || vaultCatCount != 0 {
		t.Fatalf("expected all vault records wiped, got meta=%d prompts=%d cats=%d", metaCount, vaultPromptCount, vaultCatCount)
	}

	pubCats, err := h.catSvc.List(ctx, model.SpacePublic, "")
	if err != nil || len(pubCats) != 1 || pubCats[0].ID != pubCat.ID {
		t.Fatalf("expected public categories preserved after ResetAndWipe, got %+v (%v)", pubCats, err)
	}
	pubActiveList, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil || len(pubActiveList) != 1 || pubActiveList[0].ID != pubActive.ID {
		t.Fatalf("expected public active prompts preserved after ResetAndWipe, got %+v (%v)", pubActiveList, err)
	}
	pubTrashList, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic, OnlyTrash: true}, "")
	if err != nil || len(pubTrashList) != 1 || pubTrashList[0].ID != pubTrashed.ID {
		t.Fatalf("expected public trashed prompts preserved after ResetAndWipe, got %+v (%v)", pubTrashList, err)
	}

	if _, err := h.vaultSvc.Setup(ctx, "fresh-start-1"); err != nil {
		t.Fatalf("re-setup after wipe: %v", err)
	}
}

func TestVaultEncryptionNoPlaintextLeakageAndCRUD(t *testing.T) {
	h := newPhase2Harness(t)
	ctx := t.Context()

	auth, err := h.vaultSvc.Setup(ctx, "vault-pass-99")
	if err != nil {
		t.Fatalf("setup vault: %v", err)
	}
	token := auth.Token

	vCatA, err := h.catSvc.Create(ctx, model.SpaceVault, "API Secrets", token)
	if err != nil {
		t.Fatalf("create vault cat A: %v", err)
	}
	vCatB, err := h.catSvc.Create(ctx, model.SpaceVault, "Private Prompts", token)
	if err != nil {
		t.Fatalf("create vault cat B: %v", err)
	}
	if vCatA.Name != "API Secrets" || vCatB.Name != "Private Prompts" {
		t.Fatalf("expected decrypted category names returned, got %q / %q", vCatA.Name, vCatB.Name)
	}

	var storedCatName string
	var storedCatNonce []byte
	if err := h.store.DB().QueryRowContext(ctx,
		`SELECT name, name_nonce FROM categories WHERE id = ?`, vCatA.ID,
	).Scan(&storedCatName, &storedCatNonce); err != nil {
		t.Fatalf("query raw vault category: %v", err)
	}
	if storedCatName == "API Secrets" || strings.Contains(storedCatName, "API") || len(storedCatNonce) != crypto.NonceSize {
		t.Fatalf("vault category leaked plaintext or missing nonce: name=%q nonceLen=%d", storedCatName, len(storedCatNonce))
	}
	if _, err := base64.StdEncoding.DecodeString(storedCatName); err != nil {
		t.Fatalf("expected base64-encoded vault category name, got %q: %v", storedCatName, err)
	}

	renamedCatA, err := h.catSvc.Rename(ctx, vCatA.ID, "Cloud Keys", token)
	if err != nil || renamedCatA.Name != "Cloud Keys" {
		t.Fatalf("rename vault cat A: %+v (%v)", renamedCatA, err)
	}
	if err := h.catSvc.Reorder(ctx, model.SpaceVault, []string{vCatB.ID, vCatA.ID}, token); err != nil {
		t.Fatalf("reorder vault categories: %v", err)
	}
	reorderedCats, err := h.catSvc.List(ctx, model.SpaceVault, token)
	if err != nil || len(reorderedCats) != 2 || reorderedCats[0].ID != vCatB.ID || reorderedCats[1].Name != "Cloud Keys" {
		t.Fatalf("unexpected reordered vault categories: %+v (%v)", reorderedCats, err)
	}

	vp1, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpaceVault,
		CategoryID: &vCatA.ID,
		Title:      "  AWS Root Runbook  ",
		Content:    "Assume 100% IAM role for {{account_id}} in foo_bar",
		Tags:       []string{"AWS", "Ops", "aws"},
	}, token)
	if err != nil {
		t.Fatalf("create vp1: %v", err)
	}
	if vp1.Title != "AWS Root Runbook" || !slices.Equal(vp1.Tags, []string{"AWS", "Ops"}) {
		t.Fatalf("unexpected created vp1: %+v", vp1)
	}

	assertRawVaultPromptSealed := func(id string, secrets ...string) ([]byte, []byte) {
		t.Helper()
		var rawTitle, rawContent, rawTagsJSON string
		var rawCT, rawNonce []byte
		if err := h.store.DB().QueryRowContext(ctx,
			`SELECT title, content, tags_json, payload_ciphertext, payload_nonce FROM prompts WHERE id = ?`,
			id,
		).Scan(&rawTitle, &rawContent, &rawTagsJSON, &rawCT, &rawNonce); err != nil {
			t.Fatalf("query raw vault prompt %s: %v", id, err)
		}
		if rawTitle != "" || rawContent != "" || rawTagsJSON != "[]" {
			t.Fatalf("vault prompt leaked plaintext columns: title=%q content=%q tags=%q",
				rawTitle, rawContent, rawTagsJSON)
		}
		if len(rawCT) == 0 || len(rawNonce) != crypto.NonceSize {
			t.Fatalf("expected encrypted payload + 12B nonce, got ctLen=%d nonceLen=%d", len(rawCT), len(rawNonce))
		}
		for _, secret := range secrets {
			if bytes.Contains(rawCT, []byte(secret)) {
				t.Fatalf("ciphertext unexpectedly contained plaintext %q", secret)
			}
		}
		return rawCT, rawNonce
	}
	ctBefore, nonceBefore := assertRawVaultPromptSealed(vp1.ID, "AWS Root Runbook", "IAM role", "Ops")

	updatedVP1, err := h.prmSvc.Update(ctx, vp1.ID, model.UpdatePromptInput{
		CategoryID: &vCatA.ID,
		Title:      "AWS Breakglass Guide",
		Content:    "Use MFA for 100% of foo_bar accounts {{env}}",
		Tags:       []string{"Cloud", "IAM"},
	}, token)
	if err != nil {
		t.Fatalf("update vp1: %v", err)
	}
	if updatedVP1.Title != "AWS Breakglass Guide" || !slices.Equal(updatedVP1.Tags, []string{"Cloud", "IAM"}) {
		t.Fatalf("unexpected updated vp1: %+v", updatedVP1)
	}
	ctAfter, nonceAfter := assertRawVaultPromptSealed(vp1.ID, "AWS Breakglass Guide", "MFA", "IAM")
	if bytes.Equal(nonceBefore, nonceAfter) || bytes.Equal(ctBefore, ctAfter) {
		t.Fatal("expected Update to use fresh nonce and produce new ciphertext")
	}

	vp2, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpaceVault,
		CategoryID: nil,
		Title:      "Signing Key Rotation",
		Content:    "Secret script {{key_id}}",
		Tags:       []string{"Security"},
	}, token)
	if err != nil {
		t.Fatalf("create vp2: %v", err)
	}
	vp3, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpaceVault,
		CategoryID: &vCatB.ID,
		Title:      "Incident Comms",
		Content:    "Draft notice",
		Tags:       []string{"cloud", "comms"},
	}, token)
	if err != nil {
		t.Fatalf("create vp3: %v", err)
	}

	hideOnCopy := true
	if _, err := h.setSvc.Update(ctx, model.AppSettingsPatch{HideOnCopy: &hideOnCopy}); err != nil {
		t.Fatalf("enable hideOnCopy: %v", err)
	}
	copiedVP2, err := h.prmSvc.RecordCopy(ctx, vp2.ID, "", token)
	if err != nil {
		t.Fatalf("RecordCopy raw vault prompt: %v", err)
	}
	if copiedVP2.CopyCount != 1 || copiedVP2.LastCopiedAt == nil || copiedVP2.Content != "Secret script {{key_id}}" {
		t.Fatalf("unexpected RecordCopy result: %+v", copiedVP2)
	}
	if !slices.Equal(h.host.clipboardHistory, []string{"Secret script {{key_id}}"}) {
		t.Fatalf("expected clipboard to receive decrypted vault content, got %v", h.host.clipboardHistory)
	}
	if h.host.hideCount != 1 {
		t.Fatalf("expected hideCount=1, got %d", h.host.hideCount)
	}
	if _, err := h.prmSvc.RecordCopy(ctx, vp2.ID, "Secret script key-42", token); err != nil {
		t.Fatalf("RecordCopy rendered vault prompt: %v", err)
	}
	if h.host.clipboardHistory[1] != "Secret script key-42" {
		t.Fatalf("expected rendered text in clipboard, got %v", h.host.clipboardHistory)
	}

	setMetrics := func(id string, copies int, created string, updated string) {
		t.Helper()
		if _, err := h.store.DB().ExecContext(ctx,
			`UPDATE prompts SET copy_count = ?, created_at = ?, updated_at = ? WHERE id = ?`,
			copies, created, updated, id,
		); err != nil {
			t.Fatalf("set metrics %s: %v", id, err)
		}
	}
	setMetrics(vp1.ID, 12, "2026-12-01T00:00:01Z", "2026-12-01T00:00:30Z")
	setMetrics(vp2.ID, 2, "2026-12-01T00:00:02Z", "2026-12-01T00:00:10Z")
	setMetrics(vp3.ID, 7, "2026-12-01T00:00:03Z", "2026-12-01T00:00:20Z")

	assertVaultOrder := func(filter model.PromptFilter, want ...string) {
		t.Helper()
		res, err := h.prmSvc.List(ctx, filter, token)
		if err != nil {
			t.Fatalf("vault List %+v: %v", filter, err)
		}
		got := make([]string, 0, len(res))
		for _, item := range res {
			got = append(got, item.ID)
		}
		if !slices.Equal(got, want) {
			t.Fatalf("vault List %+v: got %v, want %v", filter, got, want)
		}
	}

	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault}, vp1.ID, vp3.ID, vp2.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, SortBy: model.SortByCopyCount}, vp1.ID, vp3.ID, vp2.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, SortBy: model.SortByCreatedAt}, vp3.ID, vp2.ID, vp1.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, CategoryID: "uncategorized"}, vp2.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, CategoryID: vCatA.ID}, vp1.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Tag: "cloud"}, vp1.ID, vp3.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Query: "breakglass"}, vp1.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Query: "100%"}, vp1.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Query: "foo_bar"}, vp1.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Query: "1000"})
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Query: "key_id"}, vp2.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Query: "iam"}, vp1.ID)
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, Query: "["})

	if err := h.catSvc.Delete(ctx, vCatA.ID, token); err != nil {
		t.Fatalf("delete vault cat A: %v", err)
	}
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, CategoryID: "uncategorized"}, vp1.ID, vp2.ID)

	pubPrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Public Trash Survivor",
		Content: "Keep me",
	}, "")
	if err != nil {
		t.Fatalf("create public prompt: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, pubPrompt.ID, ""); err != nil {
		t.Fatalf("soft delete public prompt: %v", err)
	}

	if err := h.prmSvc.SoftDelete(ctx, vp1.ID, token); err != nil {
		t.Fatalf("soft delete vp1: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, vp3.ID, token); err != nil {
		t.Fatalf("soft delete vp3: %v", err)
	}
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, OnlyTrash: true}, vp3.ID, vp1.ID)
	if _, err := h.prmSvc.RecordCopy(ctx, vp1.ID, "", token); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash on trashed vault RecordCopy, got %v", err)
	}
	if _, err := h.prmSvc.Update(ctx, vp1.ID, model.UpdatePromptInput{Title: "x", Content: "y"}, token); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash on trashed vault Update, got %v", err)
	}
	if err := h.prmSvc.PermanentDelete(ctx, vp2.ID, token); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation permanently deleting active vault prompt, got %v", err)
	}
	if err := h.prmSvc.Restore(ctx, vp1.ID, token); err != nil {
		t.Fatalf("restore vp1: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, vp1.ID, token); err != nil {
		t.Fatalf("re-soft delete vp1: %v", err)
	}
	if err := h.prmSvc.PermanentDelete(ctx, vp3.ID, token); err != nil {
		t.Fatalf("permanent delete vp3: %v", err)
	}
	if err := h.prmSvc.EmptyTrash(ctx, model.SpaceVault, token); err != nil {
		t.Fatalf("empty vault trash: %v", err)
	}
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault, OnlyTrash: true})
	assertVaultOrder(model.PromptFilter{Space: model.SpaceVault}, vp2.ID)

	pubTrash, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic, OnlyTrash: true}, "")
	if err != nil || len(pubTrash) != 1 || pubTrash[0].ID != pubPrompt.ID {
		t.Fatalf("expected public trash untouched by vault EmptyTrash, got %+v (%v)", pubTrash, err)
	}

	badToken := "invalid.jwt.token"
	if _, err := h.catSvc.List(ctx, model.SpaceVault, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on CategoryService.List, got %v", err)
	}
	if _, err := h.catSvc.Create(ctx, model.SpaceVault, "Bad", badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on CategoryService.Create, got %v", err)
	}
	if _, err := h.catSvc.Rename(ctx, vCatB.ID, "Bad", badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on CategoryService.Rename, got %v", err)
	}
	if err := h.catSvc.Reorder(ctx, model.SpaceVault, []string{vCatB.ID}, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on CategoryService.Reorder, got %v", err)
	}
	if err := h.catSvc.Delete(ctx, vCatB.ID, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on CategoryService.Delete, got %v", err)
	}
	if _, err := h.prmSvc.Update(ctx, vp2.ID, model.UpdatePromptInput{Title: "x", Content: "y"}, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on PromptService.Update, got %v", err)
	}
	if _, err := h.prmSvc.RecordCopy(ctx, vp2.ID, "", badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on PromptService.RecordCopy, got %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, vp2.ID, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on PromptService.SoftDelete, got %v", err)
	}
	if err := h.prmSvc.EmptyTrash(ctx, model.SpaceVault, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on PromptService.EmptyTrash, got %v", err)
	}
}

func TestBidirectionalMoveSpaceAndSecurityBoundaries(t *testing.T) {
	h := newPhase2Harness(t)
	ctx := t.Context()

	auth, err := h.vaultSvc.Setup(ctx, "move-pass-123")
	if err != nil {
		t.Fatalf("setup vault: %v", err)
	}
	token := auth.Token

	pubCat, err := h.catSvc.Create(ctx, model.SpacePublic, "Public Dev", "")
	if err != nil {
		t.Fatalf("create public cat: %v", err)
	}
	vaultCat, err := h.catSvc.Create(ctx, model.SpaceVault, "Vault Sec", token)
	if err != nil {
		t.Fatalf("create vault cat: %v", err)
	}

	pubPrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpacePublic,
		CategoryID: &pubCat.ID,
		Title:      "Deployment Script",
		Content:    "deploy --token {{api_token}}",
		Tags:       []string{"Deploy", "Ops"},
	}, "")
	if err != nil {
		t.Fatalf("create public prompt: %v", err)
	}
	if _, err := h.prmSvc.RecordCopy(ctx, pubPrompt.ID, "deploy --token abc", ""); err != nil {
		t.Fatalf("record copy before move: %v", err)
	}

	trashedPublic, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Trashed Public",
		Content: "Do not move",
	}, "")
	if err != nil {
		t.Fatalf("create trashed public: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, trashedPublic.ID, ""); err != nil {
		t.Fatalf("soft delete trashedPublic: %v", err)
	}

	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpaceVault, nil, "bad-token"); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on MoveSpace, got %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpacePublic, nil, token); !errors.Is(err, model.ErrSameSpace) {
		t.Fatalf("expected ErrSameSpace on public -> public while unlocked, got %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, trashedPublic.ID, model.SpaceVault, &vaultCat.ID, token); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash moving trashed public prompt, got %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpaceVault, &pubCat.ID, token); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation moving public -> vault with public category ID, got %v", err)
	}

	movedToVault, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpaceVault, &vaultCat.ID, token)
	if err != nil {
		t.Fatalf("MoveSpace public -> vault: %v", err)
	}
	if movedToVault.Space != model.SpaceVault || movedToVault.CategoryID == nil || *movedToVault.CategoryID != vaultCat.ID {
		t.Fatalf("unexpected movedToVault space/category: %+v", movedToVault)
	}
	if movedToVault.Title != "Deployment Script" || movedToVault.Content != "deploy --token {{api_token}}" ||
		!slices.Equal(movedToVault.Tags, []string{"Deploy", "Ops"}) ||
		movedToVault.CopyCount != 1 || movedToVault.LastCopiedAt == nil {
		t.Fatalf("expected fields & metrics preserved on public -> vault move, got %+v", movedToVault)
	}

	var rawTitle, rawContent, rawTagsJSON string
	var rawCT, rawNonce []byte
	if err := h.store.DB().QueryRowContext(ctx,
		`SELECT title, content, tags_json, payload_ciphertext, payload_nonce FROM prompts WHERE id = ?`,
		pubPrompt.ID,
	).Scan(&rawTitle, &rawContent, &rawTagsJSON, &rawCT, &rawNonce); err != nil {
		t.Fatalf("query raw movedToVault row: %v", err)
	}
	if rawTitle != "" || rawContent != "" || rawTagsJSON != "[]" {
		t.Fatalf("expected plaintext wiped after public -> vault, got title=%q content=%q tags=%q",
			rawTitle, rawContent, rawTagsJSON)
	}
	if len(rawCT) == 0 || len(rawNonce) != crypto.NonceSize || bytes.Contains(rawCT, []byte("Deployment Script")) {
		t.Fatalf("expected sealed payload after public -> vault, got ctLen=%d nonceLen=%d", len(rawCT), len(rawNonce))
	}

	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpaceVault, nil, token); !errors.Is(err, model.ErrSameSpace) {
		t.Fatalf("expected ErrSameSpace on vault -> vault, got %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpacePublic, &vaultCat.ID, token); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation moving vault -> public with vault category ID, got %v", err)
	}

	trashedVault, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpaceVault,
		Title:   "Trashed Vault",
		Content: "Secret",
	}, token)
	if err != nil {
		t.Fatalf("create trashedVault: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, trashedVault.ID, token); err != nil {
		t.Fatalf("soft delete trashedVault: %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, trashedVault.ID, model.SpacePublic, nil, token); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash moving trashed vault prompt, got %v", err)
	}

	movedToPublic, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpacePublic, &pubCat.ID, token)
	if err != nil {
		t.Fatalf("MoveSpace vault -> public: %v", err)
	}
	if movedToPublic.Space != model.SpacePublic || movedToPublic.CategoryID == nil || *movedToPublic.CategoryID != pubCat.ID {
		t.Fatalf("unexpected movedToPublic space/category: %+v", movedToPublic)
	}
	if movedToPublic.Title != "Deployment Script" || movedToPublic.Content != "deploy --token {{api_token}}" ||
		!slices.Equal(movedToPublic.Tags, []string{"Deploy", "Ops"}) ||
		movedToPublic.CopyCount != 1 {
		t.Fatalf("expected fields & metrics preserved on vault -> public move, got %+v", movedToPublic)
	}

	var ctIsNull, nonceIsNull bool
	if err := h.store.DB().QueryRowContext(ctx,
		`SELECT title, content, tags_json, payload_ciphertext IS NULL, payload_nonce IS NULL FROM prompts WHERE id = ?`,
		pubPrompt.ID,
	).Scan(&rawTitle, &rawContent, &rawTagsJSON, &ctIsNull, &nonceIsNull); err != nil {
		t.Fatalf("query raw movedToPublic row: %v", err)
	}
	if !ctIsNull || !nonceIsNull {
		t.Fatalf("expected payload_ciphertext and payload_nonce to be NULL after vault -> public, got ctIsNull=%v nonceIsNull=%v",
			ctIsNull, nonceIsNull)
	}
	if rawTitle != "Deployment Script" || rawContent != "deploy --token {{api_token}}" ||
		rawTagsJSON != `["Deploy","Ops"]` {
		t.Fatalf("unexpected restored plaintext columns: title=%q content=%q tags=%q",
			rawTitle, rawContent, rawTagsJSON)
	}

	if err := h.vaultSvc.Lock(ctx); err != nil {
		t.Fatalf("lock vault: %v", err)
	}
	pubList, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpacePublic}, "")
	if err != nil || len(pubList) != 1 || pubList[0].ID != pubPrompt.ID {
		t.Fatalf("expected moved prompt accessible in public space after Lock, got %+v (%v)", pubList, err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpaceVault, nil, token); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on MoveSpace after Lock, got %v", err)
	}

	auth2, err := h.vaultSvc.Unlock(ctx, "move-pass-123")
	if err != nil {
		t.Fatalf("re-unlock vault: %v", err)
	}
	uncatVault, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpaceVault, nil, auth2.Token)
	if err != nil || uncatVault.CategoryID != nil || uncatVault.Space != model.SpaceVault {
		t.Fatalf("expected move public -> vault uncategorized, got %+v (%v)", uncatVault, err)
	}
	uncatPublic, err := h.prmSvc.MoveSpace(ctx, pubPrompt.ID, model.SpacePublic, nil, auth2.Token)
	if err != nil || uncatPublic.CategoryID != nil || uncatPublic.Space != model.SpacePublic {
		t.Fatalf("expected move vault -> public uncategorized, got %+v (%v)", uncatPublic, err)
	}
}

func TestVaultPromptInBoardFlagToggleAndOnlyInBoardFilter(t *testing.T) {
	h := newPhase2Harness(t)
	ctx := t.Context()

	auth, err := h.vaultSvc.Setup(ctx, "board-pass-123")
	if err != nil {
		t.Fatalf("setup vault: %v", err)
	}
	token := auth.Token

	vaultCat, err := h.catSvc.Create(ctx, model.SpaceVault, "Board Vault", token)
	if err != nil {
		t.Fatalf("create vault category: %v", err)
	}

	boarded, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:      model.SpaceVault,
		CategoryID: &vaultCat.ID,
		Title:      "Vault Boarded",
		Content:    "secret board body",
		Tags:       []string{"Ops"},
		InBoard:    true,
	}, token)
	if err != nil {
		t.Fatalf("create boarded vault prompt: %v", err)
	}
	if !boarded.InBoard {
		t.Fatalf("expected vault Create to persist InBoard=true, got %+v", boarded)
	}

	plain, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpaceVault,
		Title:   "Vault Plain",
		Content: "secret plain body",
	}, token)
	if err != nil {
		t.Fatalf("create plain vault prompt: %v", err)
	}
	if plain.InBoard {
		t.Fatalf("expected vault Create to default InBoard=false, got %+v", plain)
	}

	trashed, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpaceVault,
		Title:   "Vault Trashed",
		Content: "secret trashed body",
		InBoard: true,
	}, token)
	if err != nil {
		t.Fatalf("create trashed vault prompt: %v", err)
	}
	if err := h.prmSvc.SoftDelete(ctx, trashed.ID, token); err != nil {
		t.Fatalf("soft delete trashed vault prompt: %v", err)
	}

	assertVaultBoardIDs := func(filter model.PromptFilter, want ...string) {
		t.Helper()
		res, err := h.prmSvc.List(ctx, filter, token)
		if err != nil {
			t.Fatalf("vault list with filter %+v failed: %v", filter, err)
		}
		got := make([]string, 0, len(res))
		for _, item := range res {
			got = append(got, item.ID)
		}
		slices.Sort(got)
		wantSorted := slices.Clone(want)
		slices.Sort(wantSorted)
		if !slices.Equal(got, wantSorted) {
			t.Fatalf("vault filter %+v: expected %v, got %v", filter, wantSorted, got)
		}
	}

	assertVaultBoardIDs(model.PromptFilter{Space: model.SpaceVault}, boarded.ID, plain.ID)
	assertVaultBoardIDs(model.PromptFilter{Space: model.SpaceVault, OnlyInBoard: true}, boarded.ID)
	assertVaultBoardIDs(model.PromptFilter{Space: model.SpaceVault, OnlyInBoard: true, CategoryID: "uncategorized"})

	unboarded, err := h.prmSvc.ToggleBoard(ctx, boarded.ID, token)
	if err != nil {
		t.Fatalf("toggle vault board off: %v", err)
	}
	if unboarded.InBoard || unboarded.Title != "Vault Boarded" || unboarded.Content != "secret board body" {
		t.Fatalf("expected decrypted prompt with InBoard=false, got %+v", unboarded)
	}

	boardedAgain, err := h.prmSvc.ToggleBoard(ctx, plain.ID, token)
	if err != nil {
		t.Fatalf("toggle vault board on: %v", err)
	}
	if !boardedAgain.InBoard || boardedAgain.Content != "secret plain body" {
		t.Fatalf("expected decrypted prompt with InBoard=true, got %+v", boardedAgain)
	}

	assertVaultBoardIDs(model.PromptFilter{Space: model.SpaceVault, OnlyInBoard: true}, plain.ID)

	updated, err := h.prmSvc.Update(ctx, boarded.ID, model.UpdatePromptInput{
		CategoryID: &vaultCat.ID,
		Title:      "Vault Boarded",
		Content:    "secret board body v2",
		Tags:       []string{"Ops"},
		InBoard:    true,
	}, token)
	if err != nil {
		t.Fatalf("update vault boarded prompt: %v", err)
	}
	if !updated.InBoard || updated.Content != "secret board body v2" {
		t.Fatalf("expected vault Update to persist InBoard=true, got %+v", updated)
	}
	assertVaultBoardIDs(model.PromptFilter{Space: model.SpaceVault, OnlyInBoard: true}, boarded.ID, plain.ID)

	if _, err := h.prmSvc.ToggleBoard(ctx, trashed.ID, token); !errors.Is(err, model.ErrPromptInTrash) {
		t.Fatalf("expected ErrPromptInTrash on trashed vault ToggleBoard, got %v", err)
	}
	if _, err := h.prmSvc.ToggleBoard(ctx, plain.ID, "invalid.jwt.token"); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on vault ToggleBoard with bad token, got %v", err)
	}

	moved, err := h.prmSvc.MoveSpace(ctx, boarded.ID, model.SpacePublic, nil, token)
	if err != nil {
		t.Fatalf("move boarded vault prompt to public: %v", err)
	}
	if !moved.InBoard {
		t.Fatalf("expected MoveSpace to preserve in_board, got %+v", moved)
	}
	movedRow, err := h.prmRepo.GetByID(ctx, boarded.ID)
	if err != nil {
		t.Fatalf("re-read moved prompt: %v", err)
	}
	if !movedRow.InBoard || movedRow.Space != model.SpacePublic {
		t.Fatalf("expected in_board preserved in SQLite after MoveSpace, got %+v", movedRow.Prompt)
	}
}

func TestVaultTagEncryptionCRUDCascadeAndWipe(t *testing.T) {
	h := newPhase2Harness(t)
	ctx := t.Context()

	if _, err := h.tagSvc.List(ctx, model.SpaceVault, ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on TagService.List while locked, got %v", err)
	}
	if _, err := h.tagSvc.Create(ctx, model.SpaceVault, "Secret", ""); !errors.Is(err, crypto.ErrVaultLocked) {
		t.Fatalf("expected ErrVaultLocked on TagService.Create while locked, got %v", err)
	}

	auth, err := h.vaultSvc.Setup(ctx, "vault-tags-1234")
	if err != nil {
		t.Fatalf("setup vault: %v", err)
	}
	token := auth.Token
	badToken := "invalid.jwt.token"

	if _, err := h.tagSvc.List(ctx, model.SpaceVault, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on TagService.List, got %v", err)
	}
	if _, err := h.tagSvc.Create(ctx, model.SpaceVault, "Secret", badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on TagService.Create, got %v", err)
	}

	vTagSecret, err := h.tagSvc.Create(ctx, model.SpaceVault, "  SecretTag  ", token)
	if err != nil {
		t.Fatalf("create vault tag: %v", err)
	}
	if vTagSecret.Name != "SecretTag" || vTagSecret.Space != model.SpaceVault {
		t.Fatalf("unexpected created vault tag: %+v", vTagSecret)
	}

	dupTag, err := h.tagSvc.Create(ctx, model.SpaceVault, "secrettag", token)
	if err != nil || dupTag.ID != vTagSecret.ID || dupTag.Name != "SecretTag" {
		t.Fatalf("expected idempotent duplicate vault tag, got %+v (%v)", dupTag, err)
	}

	var storedTagName string
	var storedTagNonce []byte
	if err := h.store.DB().QueryRowContext(ctx,
		`SELECT name, name_nonce FROM tags WHERE id = ?`, vTagSecret.ID,
	).Scan(&storedTagName, &storedTagNonce); err != nil {
		t.Fatalf("query raw vault tag: %v", err)
	}
	if storedTagName == "SecretTag" || strings.Contains(storedTagName, "Secret") || len(storedTagNonce) != crypto.NonceSize {
		t.Fatalf("vault tag leaked plaintext or missing nonce: name=%q nonceLen=%d", storedTagName, len(storedTagNonce))
	}
	if _, err := base64.StdEncoding.DecodeString(storedTagName); err != nil {
		t.Fatalf("expected base64 ciphertext for vault tag, got %q: %v", storedTagName, err)
	}

	if _, err := h.tagSvc.Rename(ctx, vTagSecret.ID, "Bad", badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on TagService.Rename, got %v", err)
	}
	if err := h.tagSvc.Delete(ctx, vTagSecret.ID, badToken); !errors.Is(err, crypto.ErrInvalidToken) {
		t.Fatalf("expected ErrInvalidToken on TagService.Delete, got %v", err)
	}

	vp1, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpaceVault,
		Title:   "Vault Key Rotation",
		Content: "rotate keys",
		Tags:    []string{"SecretTag", "Ops"},
	}, token)
	if err != nil {
		t.Fatalf("create vp1: %v", err)
	}
	vp2, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpaceVault,
		Title:   "Vault Ops Only",
		Content: "ops checklist",
		Tags:    []string{"Ops"},
	}, token)
	if err != nil {
		t.Fatalf("create vp2: %v", err)
	}

	vp1RawBefore, err := h.prmRepo.GetByID(ctx, vp1.ID)
	if err != nil {
		t.Fatalf("get raw vp1 before rename: %v", err)
	}
	vp2RawBefore, err := h.prmRepo.GetByID(ctx, vp2.ID)
	if err != nil {
		t.Fatalf("get raw vp2 before rename: %v", err)
	}

	vaultTags, err := h.tagSvc.List(ctx, model.SpaceVault, token)
	if err != nil {
		t.Fatalf("list vault tags: %v", err)
	}
	var vTagOps model.Tag
	vaultTagNames := make([]string, 0, len(vaultTags))
	for _, item := range vaultTags {
		vaultTagNames = append(vaultTagNames, item.Name)
		if item.Name == "Ops" {
			vTagOps = item
		}
	}
	if !slices.Equal(vaultTagNames, []string{"SecretTag", "Ops"}) {
		t.Fatalf("expected vault tags [SecretTag Ops], got %v", vaultTagNames)
	}

	renamed, err := h.tagSvc.Rename(ctx, vTagSecret.ID, "Classified", token)
	if err != nil || renamed.Name != "Classified" {
		t.Fatalf("rename vault tag failed: %+v (%v)", renamed, err)
	}
	if _, err := h.tagSvc.Rename(ctx, vTagOps.ID, "classified", token); !errors.Is(err, model.ErrValidation) {
		t.Fatalf("expected ErrValidation on vault tag rename collision, got %v", err)
	}
	sameRenamed, err := h.tagSvc.Rename(ctx, vTagSecret.ID, "Classified", token)
	if err != nil || sameRenamed.Name != "Classified" {
		t.Fatalf("expected exact-same vault tag rename to succeed, got %+v (%v)", sameRenamed, err)
	}

	var storedRenamedName string
	var storedRenamedNonce []byte
	if err := h.store.DB().QueryRowContext(ctx,
		`SELECT name, name_nonce FROM tags WHERE id = ?`, vTagSecret.ID,
	).Scan(&storedRenamedName, &storedRenamedNonce); err != nil {
		t.Fatalf("query raw renamed vault tag: %v", err)
	}
	if storedRenamedName == storedTagName || bytes.Equal(storedRenamedNonce, storedTagNonce) || strings.Contains(storedRenamedName, "Classified") {
		t.Fatalf("expected re-encrypted vault tag with fresh nonce and no plaintext leak")
	}

	vp1RawAfter, err := h.prmRepo.GetByID(ctx, vp1.ID)
	if err != nil {
		t.Fatalf("get raw vp1 after rename: %v", err)
	}
	vp2RawAfter, err := h.prmRepo.GetByID(ctx, vp2.ID)
	if err != nil {
		t.Fatalf("get raw vp2 after rename: %v", err)
	}
	if bytes.Equal(vp1RawBefore.PayloadNonce, vp1RawAfter.PayloadNonce) || bytes.Contains(vp1RawAfter.PayloadCiphertext, []byte("Classified")) {
		t.Fatal("expected vp1 re-sealed with fresh nonce and zero plaintext leak")
	}
	if !bytes.Equal(vp2RawBefore.PayloadNonce, vp2RawAfter.PayloadNonce) {
		t.Fatal("expected unaffected vp2 payload left untouched on tag rename")
	}

	listedAfterRename, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault, Tag: "Classified"}, token)
	if err != nil || len(listedAfterRename) != 1 || listedAfterRename[0].ID != vp1.ID ||
		!slices.Equal(listedAfterRename[0].Tags, []string{"Classified", "Ops"}) {
		t.Fatalf("expected vp1 tags cascaded to [Classified Ops], got %+v (%v)", listedAfterRename, err)
	}

	if err := h.tagSvc.Delete(ctx, vTagSecret.ID, token); err != nil {
		t.Fatalf("delete vault tag Classified: %v", err)
	}
	listedAfterDelete, err := h.prmSvc.List(ctx, model.PromptFilter{Space: model.SpaceVault}, token)
	if err != nil {
		t.Fatalf("list vault prompts after tag delete: %v", err)
	}
	for _, p := range listedAfterDelete {
		if p.ID == vp1.ID && !slices.Equal(p.Tags, []string{"Ops"}) {
			t.Fatalf("expected vp1 tags stripped to [Ops], got %v", p.Tags)
		}
	}

	pubTagKeep, err := h.tagSvc.Create(ctx, model.SpacePublic, "PublicKeep", "")
	if err != nil {
		t.Fatalf("create public tag: %v", err)
	}
	pubMovePrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpacePublic,
		Title:   "Public To Vault",
		Content: "body",
		Tags:    []string{"PubToVault"},
	}, "")
	if err != nil {
		t.Fatalf("create pubMovePrompt: %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, pubMovePrompt.ID, model.SpaceVault, nil, token); err != nil {
		t.Fatalf("MoveSpace public -> vault: %v", err)
	}
	vaultTagsAfterMove, err := h.tagSvc.List(ctx, model.SpaceVault, token)
	if err != nil {
		t.Fatalf("list vault tags after move: %v", err)
	}
	hasMovedTag := false
	for _, item := range vaultTagsAfterMove {
		if item.Name == "PubToVault" {
			hasMovedTag = true
		}
	}
	if !hasMovedTag {
		t.Fatalf("expected MoveSpace public -> vault to sync PubToVault into vault tags, got %+v", vaultTagsAfterMove)
	}

	vaultMovePrompt, err := h.prmSvc.Create(ctx, model.CreatePromptInput{
		Space:   model.SpaceVault,
		Title:   "Vault To Public",
		Content: "secret body",
		Tags:    []string{"VaultToPub"},
	}, token)
	if err != nil {
		t.Fatalf("create vaultMovePrompt: %v", err)
	}
	if _, err := h.prmSvc.MoveSpace(ctx, vaultMovePrompt.ID, model.SpacePublic, nil, token); err != nil {
		t.Fatalf("MoveSpace vault -> public: %v", err)
	}

	if err := h.vaultSvc.ResetAndWipe(ctx, "RESET"); err != nil {
		t.Fatalf("ResetAndWipe: %v", err)
	}
	var vaultTagCount int
	if err := h.store.DB().QueryRowContext(ctx, `SELECT COUNT(*) FROM tags WHERE space = 'vault'`).Scan(&vaultTagCount); err != nil {
		t.Fatalf("count vault tags after wipe: %v", err)
	}
	if vaultTagCount != 0 {
		t.Fatalf("expected 0 vault tags after ResetAndWipe, got %d", vaultTagCount)
	}

	pubTagsAfterWipe, err := h.tagSvc.List(ctx, model.SpacePublic, "")
	if err != nil {
		t.Fatalf("list public tags after wipe: %v", err)
	}
	pubTagNames := make([]string, 0, len(pubTagsAfterWipe))
	for _, item := range pubTagsAfterWipe {
		pubTagNames = append(pubTagNames, item.Name)
	}
	if !slices.Contains(pubTagNames, pubTagKeep.Name) || !slices.Contains(pubTagNames, "VaultToPub") {
		t.Fatalf("expected public tags preserved after ResetAndWipe, got %v", pubTagNames)
	}
}
