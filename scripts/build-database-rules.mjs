#!/usr/bin/env node
/**
 * Generates database.rules.json (Realtime Database rules have no functions,
 * so the role checks are composed here). Run: node scripts/build-database-rules.mjs
 *
 * Roles are mirrored from Firestore /users into RTDB /staff/{uid} = {role, active}
 * by the admin dashboard; ESP32 accounts are bound in /device_accounts/{uid} = deviceId.
 */
import { writeFileSync } from 'node:fs';

const staffRole = `root.child('staff').child(auth.uid).child('role').val()`;
const isStaff   = `(auth != null && root.child('staff').child(auth.uid).child('active').val() === true)`;
const hasRole   = (...r) => `(${isStaff} && (${r.map(x => `${staffRole} === '${x}'`).join(' || ')}))`;
const isAdmin   = hasRole('admin');
const isAttend  = hasRole('admin', 'attendant', 'entrance_attendant', 'exit_attendant');
const isDevice  = `(auth != null && root.child('device_accounts').child(auth.uid).val() === $deviceId)`;
const cmd       = `newData.child('command').val()`;

const LEGACY = ['users', 'tickets', 'iot', 'audit_logs', 'sensor_states', 'exits', 'manual_entries',
                'print_logs', 'slots', 'service_exits', 'entrances', 'commands', 'pricing', 'events'];

const rules = {
  rules: {
    '.read': false,
    '.write': false,

    // Role mirror (written by admins only; an admin cannot edit their own entry)
    staff: {
      '.read': isAdmin,
      $uid: {
        '.read': `auth != null && auth.uid === $uid`,
        '.write': `${isAdmin} && $uid !== auth.uid`,
        '.validate': `!newData.exists() || (newData.child('role').isString() && newData.child('active').isBoolean())`,
      },
    },

    // ESP32 login → device id binding
    device_accounts: {
      '.read': isAdmin,
      $uid: { '.read': `auth != null && auth.uid === $uid`, '.write': isAdmin, '.validate': `!newData.exists() || newData.isString()` },
    },

    devices: {
      '.read': isStaff,
      $deviceId: {
        '.read': isDevice,
        '.write': `${isAdmin} && !newData.exists()`,          // admin may remove a device
        info:    { '.write': isAdmin },
        status:  { '.write': isDevice },
        sensors: { '.write': isDevice },
        events: {
          '.indexOn': ['ts'],
          '.write': `${isAdmin} && !newData.exists()`,       // admin may clear the log
          $eventId: { '.write': `${isDevice} && !data.exists() && newData.exists()` },
        },
        // Command queue: staff enqueue, the ESP32 removes after running/expiring.
        commands: {
          $cmdId: {
            '.write':
              `(!newData.exists() && (${isDevice} || ${isAdmin} || (${isAttend} && data.child('issued_by').val() === auth.uid)))` +
              ` || (!data.exists() && newData.exists() && (` +
                `${isAdmin}` +
                ` || (${hasRole('entrance_attendant')} && (${cmd} === 'open_entrance_gate' || ${cmd} === 'lcd_message'))` +
                ` || (${hasRole('exit_attendant')} && (${cmd} === 'open_exit_gate' || ${cmd} === 'lcd_message'))` +
              `))`,
            '.validate':
              `!newData.exists() || (` +
                `newData.child('command').isString()` +
                ` && newData.child('command').val().matches(/^(open_entrance_gate|open_exit_gate|lcd_message|play_audio|emergency_open_all)$/)` +
                ` && newData.child('issued_by').val() === auth.uid` +
                ` && newData.child('created_at').val() === now` +
                ` && newData.child('expires_at').isNumber()` +
                ` && newData.child('expires_at').val() > now` +
                ` && newData.child('expires_at').val() <= now + 120000)`,
          },
        },
        // Execution results written by the ESP32: done | expired | rejected
        acks: {
          '.write': `${isAdmin} && !newData.exists()`,
          $cmdId: {
            '.write': isDevice,
            '.validate': `newData.child('result').val().matches(/^(done|expired|rejected)$/)`,
          },
        },
      },
    },

    // Dashboard-to-dashboard broadcast (ticket created/closed …)
    lots: {
      $lotId: {
        feed: {
          '.read': isStaff,
          '.indexOn': ['ts'],
          $eventId: {
            '.write': `${isAttend} && !data.exists() && newData.exists()`,
            '.validate': `newData.child('type').isString() && newData.child('ts').val() === now`,
          },
        },
        // legacy lot fields from the old RTDB app
        '.read': isAdmin,
      },
    },

    // Legacy data from the earlier RTDB-only app: admin read-only, nobody writes.
    ...Object.fromEntries(LEGACY.map(k => [k, { '.read': isAdmin, '.write': false }])),
    // Legacy `users` holds plaintext passwords: no application access at all
    // (only the project owner via the Firebase console / backups).
    users: { '.read': false, '.write': false },
  },
};

writeFileSync(new URL('../database.rules.json', import.meta.url), JSON.stringify(rules, null, 2) + '\n');
console.log('database.rules.json written');
