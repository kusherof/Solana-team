/**
 * Program IDL in camelCase format in order to be used in JS/TS.
 *
 * Note that this is only a type helper and is not the actual IDL. The original
 * IDL can be found at `target/idl/glimmo_social.json`.
 */
export type GlimmoSocial = {
  "address": "6JdhjwtkpvVjfQaUE86QWrsfb1nGZvboJUv38CgdguP2",
  "metadata": {
    "name": "glimmoSocial",
    "version": "0.1.0",
    "spec": "0.1.0",
    "description": "Glimmo: друзья, заявки и чат между игроками"
  },
  "instructions": [
    {
      "name": "acceptRequest",
      "docs": [
        "Принять заявку: может только тот, кому её отправили."
      ],
      "discriminator": [
        4,
        60,
        28,
        227,
        25,
        199,
        246,
        124
      ],
      "accounts": [
        {
          "name": "me",
          "signer": true
        },
        {
          "name": "friendship",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "removeFriend",
      "docs": [
        "Отклонить заявку, отменить свою или удалить друга. SOL за место возвращаются тому, кто отправил заявку."
      ],
      "discriminator": [
        20,
        242,
        121,
        78,
        224,
        41,
        145,
        64
      ],
      "accounts": [
        {
          "name": "me",
          "signer": true
        },
        {
          "name": "requester",
          "writable": true
        },
        {
          "name": "friendship",
          "writable": true
        }
      ],
      "args": []
    },
    {
      "name": "sendMessage",
      "docs": [
        "Сообщение в чат друга. Хранятся последние 16."
      ],
      "discriminator": [
        57,
        40,
        34,
        178,
        189,
        10,
        65,
        26
      ],
      "accounts": [
        {
          "name": "me",
          "signer": true
        },
        {
          "name": "friendship",
          "writable": true
        }
      ],
      "args": [
        {
          "name": "text",
          "type": "string"
        }
      ]
    },
    {
      "name": "sendRequest",
      "docs": [
        "Отправить заявку в друзья. Аккаунт дружбы создаётся сразу, чтобы второму игроку нечего было платить.",
        "`lo` и `hi` — два игрока в порядке возрастания адресов (один из них — отправитель)."
      ],
      "discriminator": [
        187,
        167,
        250,
        39,
        135,
        91,
        252,
        22
      ],
      "accounts": [
        {
          "name": "me",
          "writable": true,
          "signer": true
        },
        {
          "name": "lo"
        },
        {
          "name": "hi"
        },
        {
          "name": "friendship",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  102,
                  114,
                  105,
                  101,
                  110,
                  100
                ]
              },
              {
                "kind": "account",
                "path": "lo"
              },
              {
                "kind": "account",
                "path": "hi"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": []
    },
    {
      "name": "setProfile",
      "docs": [
        "Создать или переименовать профиль."
      ],
      "discriminator": [
        221,
        221,
        195,
        121,
        133,
        71,
        113,
        170
      ],
      "accounts": [
        {
          "name": "owner",
          "writable": true,
          "signer": true
        },
        {
          "name": "profile",
          "writable": true,
          "pda": {
            "seeds": [
              {
                "kind": "const",
                "value": [
                  112,
                  114,
                  111,
                  102,
                  105,
                  108,
                  101
                ]
              },
              {
                "kind": "account",
                "path": "owner"
              }
            ]
          }
        },
        {
          "name": "systemProgram",
          "address": "11111111111111111111111111111111"
        }
      ],
      "args": [
        {
          "name": "name",
          "type": "string"
        }
      ]
    }
  ],
  "accounts": [
    {
      "name": "friendship",
      "discriminator": [
        131,
        16,
        7,
        208,
        43,
        72,
        30,
        137
      ]
    },
    {
      "name": "profile",
      "discriminator": [
        184,
        101,
        165,
        188,
        95,
        63,
        127,
        188
      ]
    }
  ],
  "errors": [
    {
      "code": 6000,
      "name": "badName",
      "msg": "Имя: от 1 до 24 байт"
    },
    {
      "code": 6001,
      "name": "badOrder",
      "msg": "Адреса игроков должны идти по возрастанию, и это разные игроки"
    },
    {
      "code": 6002,
      "name": "notPending",
      "msg": "Заявка уже принята"
    },
    {
      "code": 6003,
      "name": "ownRequest",
      "msg": "Свою заявку принимает другой игрок"
    },
    {
      "code": 6004,
      "name": "badText",
      "msg": "Сообщение: от 1 до 140 байт"
    },
    {
      "code": 6005,
      "name": "notFriends",
      "msg": "Писать можно только друзьям"
    },
    {
      "code": 6006,
      "name": "notMember",
      "msg": "Вы не участник этой дружбы"
    }
  ],
  "types": [
    {
      "name": "friendship",
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "a",
            "type": "pubkey"
          },
          {
            "name": "b",
            "type": "pubkey"
          },
          {
            "name": "requester",
            "type": "pubkey"
          },
          {
            "name": "created",
            "type": "i64"
          },
          {
            "name": "since",
            "type": "i64"
          },
          {
            "name": "last",
            "type": "i64"
          },
          {
            "name": "count",
            "type": "u32"
          },
          {
            "name": "status",
            "type": "u8"
          },
          {
            "name": "bump",
            "type": "u8"
          },
          {
            "name": "pad",
            "type": {
              "array": [
                "u8",
                2
              ]
            }
          },
          {
            "name": "messages",
            "type": {
              "array": [
                {
                  "defined": {
                    "name": "message"
                  }
                },
                16
              ]
            }
          }
        ]
      }
    },
    {
      "name": "message",
      "serialization": "bytemuck",
      "repr": {
        "kind": "c"
      },
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "ts",
            "type": "i64"
          },
          {
            "name": "from",
            "docs": [
              "0 — написал `a`, 1 — написал `b`"
            ],
            "type": "u8"
          },
          {
            "name": "len",
            "type": "u8"
          },
          {
            "name": "text",
            "type": {
              "array": [
                "u8",
                140
              ]
            }
          },
          {
            "name": "pad",
            "type": {
              "array": [
                "u8",
                10
              ]
            }
          }
        ]
      }
    },
    {
      "name": "profile",
      "type": {
        "kind": "struct",
        "fields": [
          {
            "name": "owner",
            "type": "pubkey"
          },
          {
            "name": "name",
            "type": "string"
          },
          {
            "name": "created",
            "type": "i64"
          },
          {
            "name": "bump",
            "type": "u8"
          }
        ]
      }
    }
  ]
};
