import test from "node:test";
import assert from "node:assert/strict";
import {username, validUsername, bindUsername} from "./public/username.js";

test("GitHub profiles, repository links and named Gists retain only the owner", () => {
  for (const input of ["Octo-Cat"," @Octo-Cat ","github.com/Octo-Cat/",
    "https://www.github.com/Octo-Cat?tab=repositories#top",
    "https://github.com/Octo-Cat/project/pull/2",
    "https://gist.github.com/Octo-Cat\u00a0",
    "gist.github.com/Octo-Cat/1234567890abcdef1234#file-readme"]) {
    assert.equal(username(input),"Octo-Cat");
  }
});
test("Other hosts, non-profile pages and invalid handles don't start a search", () => {
  for(const input of ["https://github.com.example.org/name","https://github.com@other.net/name",
    "https://github.com/","github.com/orgs/example","github.com/settings/profile",
    "gist.github.com/abcdef1234567890abcd","github.com/user.name","github.com/"+"x".repeat(40)]) {
    assert.equal(validUsername(username(input)),false);
  }
});
test("Pasting replaces the target and typing a link waits for the complete name",()=>{
  const field = new EventTarget();
  field.value = "torvalds";
  bindUsername(field);
  const paste = new Event("paste",{cancelable:true});
  paste.clipboardData = {getData:()=>"https://gist.github.com/SomeUser/"+"a".repeat(32)};
  field.dispatchEvent(paste);
  assert.equal(paste.defaultPrevented,true);
  assert.equal(field.value,"SomeUser");
  field.value = "";
  for(const char of "github.com/Octo-Cat"){
    field.value+=char;
    field.dispatchEvent(Object.assign(new Event("input"),{inputType:"insertText",data:char}));
  }
  field.dispatchEvent(new Event("blur"));
  assert.equal(field.value,"Octo-Cat");
});
