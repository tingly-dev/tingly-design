package design

import (
	"crypto/rand"
	"encoding/json"
	"errors"
	"io/fs"
	"os"
)

// Read only the keys of Node's local registries; never resolve a linked path.
func registry(root *os.Root, path string) (map[string]string, error) {
	entries := map[string]string{}
	info, err := root.Lstat(path)
	if errors.Is(err, fs.ErrNotExist) {
		return entries, nil
	}
	if err != nil || !info.Mode().IsRegular() {
		return nil, fs.ErrInvalid
	}
	b, err := read(root, path, maxText)
	if err != nil || json.Unmarshal(b, &entries) != nil || entries == nil {
		return nil, fs.ErrInvalid
	}
	return entries, nil
}

func available(root *os.Root, name string, links map[string]string) error {
	if !projectName.MatchString(name) {
		return fs.ErrInvalid
	}
	if _, linked := links[name]; linked {
		return fs.ErrExist
	}
	_, err := root.Lstat(name)
	if err == nil {
		return fs.ErrExist
	}
	if errors.Is(err, fs.ErrNotExist) {
		return nil
	}
	return err
}

// Caller serializes lifecycle operations. Stage under a fresh hidden name;
// never put starter content in a pre-existing directory, even an empty one.
func publishBlank(root *os.Root, name string, files map[string]string) error {
	links, err := registry(root, ".links.json")
	if err != nil {
		return err
	}
	if err = available(root, name, links); err != nil {
		return err
	}
	stage := ".blank-" + rand.Text()
	if err = root.Mkdir(stage, 0700); err != nil {
		return err
	}
	defer root.RemoveAll(stage)
	dir, err := root.OpenRoot(stage)
	if err != nil {
		return err
	}
	for rel, text := range files {
		if err = replace(dir, rel, text); err != nil {
			break
		}
	}
	dir.Close()
	if err != nil {
		return err
	}
	if err = available(root, name, links); err != nil {
		return err
	}
	return root.Rename(stage, name)
}
