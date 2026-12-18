//go:build integration

package content

import (
	"context"
	"errors"
	"testing"
	"time"

	"sta-backend/internal/dbtest"
	"sta-backend/internal/pagination"

	"github.com/google/uuid"
)

func TestListSpacesSupportsGlobalSpaceWithNullableScope(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()

	repository, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}

	spaces, err := repository.ListSpaces(ctx, nil)
	if err != nil {
		t.Fatal(err)
	}

	for _, space := range spaces {
		if space.SpaceType != "global" {
			continue
		}
		if space.AcademicYear != nil || space.SchoolCode != "" || space.ProgramCode != "" {
			t.Fatalf("global forum space has unexpected scope: %#v", space)
		}
		return
	}
	t.Fatal("global forum space was not returned")
}

func TestForumPostReplyEditAndWithdraw(t *testing.T) {
	pool := dbtest.Pool(t)
	ctx := context.Background()
	repo, err := NewPostgresRepository(pool)
	if err != nil {
		t.Fatal(err)
	}
	owner := dbtest.InsertAccount(t, ctx, pool, "forum_owner")
	member := dbtest.InsertAccount(t, ctx, pool, "forum_member")
	var spaceID uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM forum_spaces WHERE space_type = 'global'`).Scan(&spaceID); err != nil {
		t.Fatal(err)
	}
	thread, opening, err := repo.CreateThread(ctx, owner, spaceID, "討論", "主題內容")
	if err != nil {
		t.Fatal(err)
	}
	other, _, err := repo.CreateThread(ctx, member, spaceID, "另一個討論", "內容")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreatePost(ctx, member, other.ID, "跨討論串", nil, &opening.ID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("cross-thread reply: %v", err)
	}
	parent, err := repo.CreatePost(ctx, member, thread.ID, "新的回覆", nil, &opening.ID)
	if err != nil {
		t.Fatal(err)
	}
	child, err := repo.CreatePost(ctx, owner, thread.ID, "回答", nil, &parent.ID)
	if err != nil {
		t.Fatal(err)
	}
	if err := repo.UpdateOwnPost(ctx, owner, parent.ID, "修改他人的回覆"); !errors.Is(err, ErrNotFound) {
		t.Fatalf("non-owner edit: %v", err)
	}
	if err := repo.WithdrawOwnPost(ctx, owner, parent.ID); !errors.Is(err, ErrNotFound) {
		t.Fatalf("non-owner withdrawal: %v", err)
	}
	if err := repo.UpdateOwnPost(ctx, member, parent.ID, "已更新"); err != nil {
		t.Fatal(err)
	}
	posts, _, err := repo.ListPosts(ctx, &member, thread.ID, 20, pagination.Cursor{})
	if err != nil || len(posts) != 3 {
		t.Fatalf("list: %+v, %v", posts, err)
	}
	if !posts[0].Opening || posts[0].Mine || !posts[1].Mine || !posts[1].Edited ||
		posts[2].ReplyToPostID == nil || *posts[2].ReplyToPostID != parent.ID ||
		posts[2].ReplyExcerpt == nil || *posts[2].ReplyExcerpt != "已更新" {
		t.Fatalf("incorrect ownership, edit or reply fields: %+v", posts)
	}
	if err := repo.WithdrawOwnPost(ctx, member, parent.ID); err != nil {
		t.Fatal(err)
	}
	if _, err := repo.CreatePost(ctx, owner, thread.ID, "回覆已收回貼文", nil, &parent.ID); !errors.Is(err, ErrForbidden) {
		t.Fatalf("reply to withdrawn post: %v", err)
	}
	posts, _, err = repo.ListPosts(ctx, nil, thread.ID, 20, pagination.Cursor{})
	if err != nil || len(posts) != 2 || posts[1].ID != child.ID || posts[1].ReplyExcerpt != nil {
		t.Fatalf("withdrawn body visible or its reply lost: %+v, %v", posts, err)
	}
	if err := repo.WithdrawOwnPost(ctx, owner, opening.ID); err != nil {
		t.Fatal(err)
	}
	posts, _, err = repo.ListPosts(ctx, nil, thread.ID, 20, pagination.Cursor{})
	if err != nil || len(posts) != 0 {
		t.Fatalf("withdrawn thread still visible: %+v, %v", posts, err)
	}
}
