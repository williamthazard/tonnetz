const PRESENTATION_MAX_WIDTH = 480;
const PRESENTATION_MAX_HEIGHT = 169;

function createPatcherBuilder() {
  const boxes = [];
  const lines = [];
  const boxIds = new Set();

  function addBox(box) {
    if (!box || typeof box.id !== 'string' || box.id.length === 0) {
      throw new Error('Every Max box must have a non-empty string id.');
    }
    if (boxIds.has(box.id)) {
      throw new Error(`Duplicate Max box id: ${box.id}`);
    }
    boxIds.add(box.id);
    boxes.push({ box });
    return box;
  }

  function addLine(sourceId, sourceOutlet, destId, destInlet, order) {
    const patchline = {
      destination: [destId, destInlet],
      source: [sourceId, sourceOutlet],
    };
    if (typeof order === 'number') {
      patchline.order = order;
    }
    lines.push({ patchline });
  }

  return { boxes, lines, addBox, addLine };
}

function buildLatticeSubpatcher() {
  const sub = createPatcherBuilder();

  sub.addBox({
    id: 'obj-sub-in-ctrl',
    maxclass: 'inlet',
    numinlets: 0,
    numoutlets: 1,
    patching_rect: [30.0, 20.0, 30.0, 30.0],
    index: 1,
    hidden: 1,
    comment: 'Window open/control from pcontrol',
  });

  sub.addBox({
    id: 'obj-sub-in-msg',
    maxclass: 'inlet',
    numinlets: 0,
    numoutlets: 1,
    patching_rect: [300.0, 20.0, 30.0, 30.0],
    index: 2,
    hidden: 1,
    comment: 'Host state, open_lattice, and commands',
  });

  sub.addBox({
    id: 'obj-sub-route-open-lattice',
    maxclass: 'newobj',
    text: 'route open_lattice',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [120.0, 68.0, 108.0, 22.0],
    hidden: 1,
  });

  sub.addBox({
    id: 'obj-sub-msg-front',
    maxclass: 'message',
    text: 'window flags float, window exec, window front',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [30.0, 112.0, 250.0, 22.0],
    hidden: 1,
  });

  sub.addBox({
    id: 'obj-sub-deferlow',
    maxclass: 'newobj',
    text: 'deferlow',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [30.0, 148.0, 56.0, 22.0],
    hidden: 1,
  });

  sub.addBox({
    id: 'obj-sub-thispatcher',
    maxclass: 'newobj',
    text: 'thispatcher',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [30.0, 184.0, 70.0, 22.0],
    hidden: 1,
    save: {
      '#N': 'thispatcher',
    },
  });

  sub.addBox({
    id: 'obj-sub-loadmess',
    maxclass: 'newobj',
    text: 'loadmess 1',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [420.0, 20.0, 72.0, 22.0],
    hidden: 1,
  });

  sub.addBox({
    id: 'obj-sub-qmetro',
    maxclass: 'newobj',
    text: 'qmetro 120',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [420.0, 56.0, 72.0, 22.0],
    hidden: 1,
  });

  sub.addBox({
    id: 'obj-sub-msg-sync-window',
    maxclass: 'message',
    text: 'sync_window',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [420.0, 92.0, 82.0, 22.0],
    hidden: 1,
  });

  sub.addBox({
    id: 'obj-sub-jsui',
    maxclass: 'jsui',
    varname: 'tonnetz_jsui',
    filename: 'tonnetz-ui.js',
    jsarguments: [],
    border: 0,
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [0.0, 0.0, 860.0, 640.0],
  });

  sub.addBox({
    id: 'obj-sub-out',
    maxclass: 'outlet',
    numinlets: 1,
    numoutlets: 0,
    patching_rect: [300.0, 660.0, 30.0, 30.0],
    index: 1,
    hidden: 1,
    comment: 'MIDI, LOM, pattr, and UI sync messages',
  });

  sub.addLine('obj-sub-in-msg', 0, 'obj-sub-route-open-lattice', 0);
  sub.addLine('obj-sub-route-open-lattice', 0, 'obj-sub-msg-front', 0);
  sub.addLine('obj-sub-msg-front', 0, 'obj-sub-deferlow', 0);
  sub.addLine('obj-sub-deferlow', 0, 'obj-sub-thispatcher', 0);
  sub.addLine('obj-sub-route-open-lattice', 1, 'obj-sub-jsui', 0);
  sub.addLine('obj-sub-loadmess', 0, 'obj-sub-qmetro', 0);
  sub.addLine('obj-sub-qmetro', 0, 'obj-sub-msg-sync-window', 0);
  sub.addLine('obj-sub-msg-sync-window', 0, 'obj-sub-jsui', 0);
  sub.addLine('obj-sub-jsui', 0, 'obj-sub-out', 0);

  return {
    fileversion: 1,
    appversion: {
      major: 8,
      minor: 6,
      revision: 0,
      architecture: 'x64',
      modernui: 1,
    },
    classnamespace: 'box',
    rect: [120.0, 100.0, 860.0, 640.0],
    bglocked: 0,
    openinpresentation: 0,
    default_fontsize: 12.0,
    default_fontface: 0,
    default_fontname: 'Arial',
    gridonopen: 1,
    gridsize: [15.0, 15.0],
    gridsnaponopen: 1,
    objectsnaponopen: 1,
    statusbarvisible: 0,
    toolbarvisible: 0,
    lefttoolbarpinned: 0,
    toptoolbarpinned: 0,
    righttoolbarpinned: 0,
    bottomtoolbarpinned: 0,
    toolbars_unpinned_last_save: 0,
    tallnewobj: 0,
    boxanimatetime: 200,
    enablehscroll: 0,
    enablevscroll: 0,
    devicewidth: 0.0,
    description: '',
    digest: '',
    tags: '',
    style: '',
    subpatcher_template: '',
    assistshowspatchername: 0,
    boxes: sub.boxes,
    lines: sub.lines,
  };
}

/**
 * Builds the deterministic Max for Live 12 MIDI Effect patcher JSON for Tonnetz Studio.
 * Contains a 480x169 inline presentation bar, floating mgraphics lattice & Melody Roll
 * subpatcher, lossless MIDI Thru, [flush]-guarded MIDI output, [pattr] echo-gated v2
 * persistence, Live tempo & 16th-tick transport sync via [live.observer] & [plugsync~],
 * Shift polling via [modifiers], and LOM Session clip creation via [js @filename tonnetz-lom.js].
 */
export function buildTonnetzPatcherJson() {
  const root = createPatcherBuilder();

  // --- Presentation Device Strip (480 x 169) ---
  root.addBox({
    id: 'obj-ui-title',
    maxclass: 'live.comment',
    text: 'Tonnetz Studio',
    numinlets: 1,
    numoutlets: 0,
    fontsize: 13.0,
    fontface: 1,
    textjustification: 0,
    patching_rect: [15.0, 15.0, 120.0, 22.0],
    presentation: 1,
    presentation_rect: [8.0, 6.0, 120.0, 22.0],
  });

  root.addBox({
    id: 'obj-ui-bpm',
    maxclass: 'live.numbox',
    numinlets: 1,
    numoutlets: 2,
    ignoreclick: 1,
    parameter_enable: 1,
    patching_rect: [145.0, 15.0, 48.0, 18.0],
    presentation: 1,
    presentation_rect: [134.0, 8.0, 48.0, 18.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'BPM Display',
        parameter_shortname: 'BPM',
        parameter_type: 1,
        parameter_mmin: 40.0,
        parameter_mmax: 200.0,
        parameter_initial_enable: 1,
        parameter_initial: [96],
        parameter_unitstyle: 0,
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-bpm-label',
    maxclass: 'live.comment',
    text: 'BPM',
    numinlets: 1,
    numoutlets: 0,
    fontsize: 10.0,
    textjustification: 0,
    patching_rect: [198.0, 15.0, 30.0, 18.0],
    presentation: 1,
    presentation_rect: [184.0, 8.0, 30.0, 18.0],
  });

  root.addBox({
    id: 'obj-ui-key-label',
    maxclass: 'live.comment',
    text: 'Key',
    numinlets: 1,
    numoutlets: 0,
    fontsize: 10.0,
    textjustification: 0,
    patching_rect: [232.0, 15.0, 28.0, 18.0],
    presentation: 1,
    presentation_rect: [220.0, 8.0, 28.0, 18.0],
  });

  root.addBox({
    id: 'obj-ui-transpose',
    maxclass: 'live.menu',
    numinlets: 1,
    numoutlets: 3,
    parameter_enable: 1,
    patching_rect: [264.0, 15.0, 52.0, 20.0],
    presentation: 1,
    presentation_rect: [250.0, 7.0, 52.0, 20.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Key Transpose',
        parameter_shortname: 'Key',
        parameter_type: 2,
        parameter_enum: ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'],
        parameter_mmax: 11.0,
        parameter_initial_enable: 0,
        parameter_initial: [0],
        parameter_unitstyle: 9,
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-open',
    maxclass: 'live.text',
    mode: 0,
    text: 'Open Lattice',
    texton: 'Open Lattice',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 0,
    patching_rect: [330.0, 15.0, 140.0, 24.0],
    presentation: 1,
    presentation_rect: [316.0, 6.0, 156.0, 24.0],
  });

  root.addBox({
    id: 'obj-ui-chord',
    maxclass: 'live.comment',
    text: 'C',
    numinlets: 1,
    numoutlets: 0,
    fontsize: 13.0,
    fontface: 1,
    textjustification: 0,
    patching_rect: [15.0, 50.0, 148.0, 24.0],
    presentation: 1,
    presentation_rect: [8.0, 34.0, 148.0, 24.0],
  });

  root.addBox({
    id: 'obj-ui-status',
    maxclass: 'live.comment',
    text: 'Ready',
    numinlets: 1,
    numoutlets: 0,
    fontsize: 10.0,
    textjustification: 0,
    patching_rect: [170.0, 50.0, 300.0, 24.0],
    presentation: 1,
    presentation_rect: [162.0, 34.0, 310.0, 24.0],
  });

  root.addBox({
    id: 'obj-ui-play',
    maxclass: 'live.text',
    mode: 1,
    text: 'Play',
    texton: 'Stop',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 1,
    patching_rect: [15.0, 90.0, 50.0, 24.0],
    presentation: 1,
    presentation_rect: [8.0, 72.0, 50.0, 26.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Play',
        parameter_shortname: 'Play',
        parameter_type: 2,
        parameter_enum: ['off', 'on'],
        parameter_mmax: 1.0,
        parameter_initial_enable: 0,
        parameter_initial: [0],
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-loop',
    maxclass: 'live.text',
    mode: 1,
    text: 'Loop',
    texton: 'Loop',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 1,
    patching_rect: [72.0, 90.0, 50.0, 24.0],
    presentation: 1,
    presentation_rect: [62.0, 72.0, 50.0, 26.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Loop',
        parameter_shortname: 'Loop',
        parameter_type: 2,
        parameter_enum: ['off', 'on'],
        parameter_mmax: 1.0,
        parameter_initial_enable: 0,
        parameter_initial: [1],
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-sync',
    maxclass: 'live.text',
    mode: 1,
    text: 'Sync',
    texton: 'Sync',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 1,
    patching_rect: [128.0, 90.0, 50.0, 24.0],
    presentation: 1,
    presentation_rect: [116.0, 72.0, 50.0, 26.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Sync',
        parameter_shortname: 'Sync',
        parameter_type: 2,
        parameter_enum: ['off', 'on'],
        parameter_mmax: 1.0,
        parameter_initial_enable: 0,
        parameter_initial: [1],
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-octave',
    maxclass: 'live.tab',
    num_lines_patching: 1,
    num_lines_presentation: 1,
    numinlets: 1,
    numoutlets: 3,
    parameter_enable: 1,
    patching_rect: [185.0, 90.0, 92.0, 24.0],
    presentation: 1,
    presentation_rect: [172.0, 72.0, 92.0, 26.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Octave',
        parameter_shortname: 'Octave',
        parameter_type: 2,
        parameter_enum: ['-1', '0', '+1'],
        parameter_mmax: 2.0,
        parameter_initial_enable: 0,
        parameter_initial: [1],
        parameter_unitstyle: 9,
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-mute-chords',
    maxclass: 'live.text',
    mode: 1,
    text: 'Chd Mute',
    texton: 'Chd Mute',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 1,
    patching_rect: [284.0, 90.0, 66.0, 24.0],
    presentation: 1,
    presentation_rect: [270.0, 72.0, 66.0, 26.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Mute Chords',
        parameter_shortname: 'MuteChd',
        parameter_type: 2,
        parameter_enum: ['off', 'on'],
        parameter_mmax: 1.0,
        parameter_initial_enable: 0,
        parameter_initial: [0],
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-mute-melody',
    maxclass: 'live.text',
    mode: 1,
    text: 'Mel Mute',
    texton: 'Mel Mute',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 1,
    patching_rect: [356.0, 90.0, 66.0, 24.0],
    presentation: 1,
    presentation_rect: [340.0, 72.0, 66.0, 26.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Mute Melody',
        parameter_shortname: 'MuteMel',
        parameter_type: 2,
        parameter_enum: ['off', 'on'],
        parameter_mmax: 1.0,
        parameter_initial_enable: 0,
        parameter_initial: [0],
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-velocity',
    maxclass: 'live.dial',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 1,
    patching_rect: [430.0, 82.0, 56.0, 44.0],
    presentation: 1,
    presentation_rect: [416.0, 64.0, 56.0, 44.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Velocity',
        parameter_shortname: 'Vel',
        parameter_type: 1,
        parameter_mmin: 1.0,
        parameter_mmax: 127.0,
        parameter_initial_enable: 0,
        parameter_initial: [96],
        parameter_unitstyle: 0,
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-clip-target',
    maxclass: 'live.tab',
    num_lines_patching: 1,
    num_lines_presentation: 1,
    numinlets: 1,
    numoutlets: 3,
    parameter_enable: 1,
    patching_rect: [15.0, 140.0, 148.0, 24.0],
    presentation: 1,
    presentation_rect: [8.0, 120.0, 148.0, 26.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Clip Target',
        parameter_shortname: 'ClipTarget',
        parameter_type: 2,
        parameter_enum: ['All', 'Chords', 'Melody'],
        parameter_mmax: 2.0,
        parameter_initial_enable: 0,
        parameter_initial: [0],
        parameter_unitstyle: 9,
        parameter_invisible: 2,
      },
    },
  });

  root.addBox({
    id: 'obj-ui-create-clip',
    maxclass: 'live.text',
    mode: 0,
    text: 'Create Clip',
    texton: 'Create Clip',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 0,
    patching_rect: [172.0, 140.0, 112.0, 24.0],
    presentation: 1,
    presentation_rect: [164.0, 120.0, 112.0, 26.0],
  });

  root.addBox({
    id: 'obj-ui-panic',
    maxclass: 'live.text',
    mode: 0,
    text: 'Panic',
    texton: 'Panic',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 0,
    patching_rect: [292.0, 140.0, 72.0, 24.0],
    presentation: 1,
    presentation_rect: [284.0, 120.0, 72.0, 26.0],
  });

  root.addBox({
    id: 'obj-ui-preset',
    maxclass: 'live.text',
    mode: 0,
    text: 'Preset ▸',
    texton: 'Preset ▸',
    numinlets: 1,
    numoutlets: 2,
    parameter_enable: 0,
    patching_rect: [372.0, 140.0, 100.0, 24.0],
    presentation: 1,
    presentation_rect: [364.0, 120.0, 108.0, 26.0],
  });

  root.addBox({
    id: 'obj-ui-hint',
    maxclass: 'live.comment',
    text: 'Hold Shift on lattice to stack chords · Open Lattice for Split & Melody Roll',
    numinlets: 1,
    numoutlets: 0,
    fontsize: 10.0,
    textjustification: 0,
    patching_rect: [15.0, 170.0, 464.0, 18.0],
    presentation: 1,
    presentation_rect: [8.0, 149.0, 464.0, 16.0],
  });

  // --- UI Control Routing ---
  root.addBox({
    id: 'obj-open-tbb',
    maxclass: 'newobj',
    text: 't b b',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [330.0, 185.0, 40.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-open',
    maxclass: 'message',
    text: 'open',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [330.0, 215.0, 38.0, 22.0],
  });

  root.addBox({
    id: 'obj-pcontrol',
    maxclass: 'newobj',
    text: 'pcontrol',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [330.0, 245.0, 56.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-open-lattice',
    maxclass: 'message',
    text: 'open_lattice',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [380.0, 215.0, 82.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-play',
    maxclass: 'newobj',
    text: 'prepend cmd_play',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [15.0, 195.0, 108.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-loop',
    maxclass: 'newobj',
    text: 'prepend cmd_loop',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [130.0, 195.0, 108.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-sync',
    maxclass: 'newobj',
    text: 'prepend cmd_sync',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [15.0, 225.0, 108.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-oct',
    maxclass: 'newobj',
    text: 'prepend cmd_octave',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [130.0, 225.0, 120.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-vel',
    maxclass: 'newobj',
    text: 'prepend cmd_velocity',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [15.0, 255.0, 126.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-transpose',
    maxclass: 'newobj',
    text: 'prepend cmd_transpose',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [148.0, 255.0, 140.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-clip-target',
    maxclass: 'newobj',
    text: 'prepend cmd_clip_target',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [15.0, 285.0, 146.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-mute-chords',
    maxclass: 'newobj',
    text: 'prepend cmd_mute_chords',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [168.0, 285.0, 152.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-mute-melody',
    maxclass: 'newobj',
    text: 'prepend cmd_mute_melody',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [15.0, 315.0, 156.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-create-clip',
    maxclass: 'message',
    text: 'cmd_create_clip',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [178.0, 315.0, 98.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-panic',
    maxclass: 'message',
    text: 'cmd_panic',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [284.0, 315.0, 72.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-preset',
    maxclass: 'message',
    text: 'cmd_preset 1',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [364.0, 315.0, 86.0, 22.0],
  });

  // --- Floating Tonnetz Lattice Subpatcher ---
  root.addBox({
    id: 'obj-sub-lattice',
    maxclass: 'newobj',
    text: 'p TonnetzLattice',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [264.0, 345.0, 120.0, 22.0],
    patcher: buildLatticeSubpatcher(),
  });

  root.addBox({
    id: 'obj-main-route',
    maxclass: 'newobj',
    text: 'route note panic clip_create state_out status bpm_out loop_out sync_out play_out oct_out vel_out chord_out transpose_out clip_target_out mute_chords_out mute_melody_out metro_ms metro_out',
    numinlets: 1,
    numoutlets: 19,
    patching_rect: [264.0, 375.0, 860.0, 22.0],
  });

  // --- Lossless MIDI Thru & [flush]-Guarded MIDI Out ---
  root.addBox({
    id: 'obj-midiin',
    maxclass: 'newobj',
    text: 'midiin',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [45.0, 360.0, 46.0, 22.0],
  });

  root.addBox({
    id: 'obj-panic-tb',
    maxclass: 'newobj',
    text: 't b',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [165.0, 360.0, 26.0, 22.0],
  });

  root.addBox({
    id: 'obj-flush',
    maxclass: 'newobj',
    text: 'flush',
    numinlets: 2,
    numoutlets: 2,
    patching_rect: [110.0, 395.0, 44.0, 22.0],
  });

  root.addBox({
    id: 'obj-pack',
    maxclass: 'newobj',
    text: 'pack 0 0',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [110.0, 430.0, 56.0, 22.0],
  });

  root.addBox({
    id: 'obj-midiformat',
    maxclass: 'newobj',
    text: 'midiformat',
    numinlets: 7,
    numoutlets: 1,
    patching_rect: [110.0, 465.0, 68.0, 22.0],
  });

  root.addBox({
    id: 'obj-midiout',
    maxclass: 'newobj',
    text: 'midiout',
    numinlets: 1,
    numoutlets: 0,
    patching_rect: [65.0, 515.0, 52.0, 22.0],
  });

  // --- LOM Clip Builder ([js @filename tonnetz-lom.js] + native live.path anchoring) ---
  root.addBox({
    id: 'obj-clip-tbs',
    maxclass: 'newobj',
    text: 't b s',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [220.0, 365.0, 40.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-queue-clip',
    maxclass: 'newobj',
    text: 'prepend queue_clip_json',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [268.0, 395.0, 142.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-goto-track',
    maxclass: 'message',
    text: 'goto this_device canonical_parent',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [20.0, 395.0, 194.0, 22.0],
  });

  root.addBox({
    id: 'obj-path-track',
    maxclass: 'newobj',
    text: 'live.path',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [20.0, 430.0, 58.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-flush-clip',
    maxclass: 'newobj',
    text: 'prepend flush_clip_for_track',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [20.0, 465.0, 154.0, 22.0],
  });

  root.addBox({
    id: 'obj-lom-js',
    maxclass: 'newobj',
    text: 'js @filename tonnetz-lom.js',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [220.0, 495.0, 156.0, 22.0],
  });

  root.addBox({
    id: 'obj-lom-route',
    maxclass: 'newobj',
    text: 'route status',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [220.0, 530.0, 76.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-set-status',
    maxclass: 'newobj',
    text: 'prepend set_status',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [220.0, 565.0, 114.0, 22.0],
  });

  // --- [pattr] .als Persistence with Echo Gate ---
  root.addBox({
    id: 'obj-pattr-tbsb',
    maxclass: 'newobj',
    text: 't b s b',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [410.0, 365.0, 54.0, 22.0],
  });

  root.addBox({
    id: 'obj-gate-close',
    maxclass: 'message',
    text: '0',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [480.0, 400.0, 29.5, 22.0],
  });

  root.addBox({
    id: 'obj-gate-open',
    maxclass: 'message',
    text: '1',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [390.0, 400.0, 29.5, 22.0],
  });

  root.addBox({
    id: 'obj-pattr',
    maxclass: 'newobj',
    text: 'pattr tonnetz_state @parameter_enable 1',
    numinlets: 1,
    numoutlets: 3,
    parameter_enable: 1,
    patching_rect: [430.0, 435.0, 224.0, 22.0],
    saved_attribute_attributes: {
      valueof: {
        parameter_longname: 'Tonnetz State',
        parameter_shortname: 'TonnetzState',
        parameter_type: 3,
        parameter_invisible: 1,
      },
    },
  });

  root.addBox({
    id: 'obj-pattr-gate',
    maxclass: 'newobj',
    text: 'gate 1 1',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [410.0, 475.0, 54.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-restore',
    maxclass: 'newobj',
    text: 'prepend restore_state',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [410.0, 515.0, 126.0, 22.0],
  });

  // --- Display & Standalone Metro Routing ---
  root.addBox({
    id: 'obj-prep-status-ui',
    maxclass: 'newobj',
    text: 'prepend set',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [600.0, 365.0, 74.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-bpm-ui',
    maxclass: 'newobj',
    text: 'prepend set',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [685.0, 365.0, 74.0, 22.0],
  });

  root.addBox({
    id: 'obj-metro',
    maxclass: 'newobj',
    text: 'metro 156',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [780.0, 365.0, 64.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-tick16-step',
    maxclass: 'message',
    text: 'tick16_step',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [780.0, 405.0, 76.0, 22.0],
  });

  // --- Live Tempo & Toggleable Transport Sync ---
  root.addBox({
    id: 'obj-thisdevice',
    maxclass: 'newobj',
    text: 'live.thisdevice',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [560.0, 15.0, 86.0, 22.0],
  });

  root.addBox({
    id: 'obj-live-defer',
    maxclass: 'newobj',
    text: 'deferlow',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [560.0, 48.0, 56.0, 22.0],
  });

  root.addBox({
    id: 'obj-live-tbb',
    maxclass: 'newobj',
    text: 't b b',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [560.0, 80.0, 36.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-prop-tempo',
    maxclass: 'message',
    text: 'property tempo',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [630.0, 115.0, 92.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-prop-play',
    maxclass: 'message',
    text: 'property is_playing',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [740.0, 115.0, 110.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-path-tempo',
    maxclass: 'message',
    text: 'path live_set',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [530.0, 115.0, 80.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-path-play',
    maxclass: 'message',
    text: 'path live_set',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [865.0, 115.0, 80.0, 22.0],
  });

  root.addBox({
    id: 'obj-path-tempo',
    maxclass: 'newobj',
    text: 'live.path',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [530.0, 150.0, 58.0, 22.0],
  });

  root.addBox({
    id: 'obj-path-play',
    maxclass: 'newobj',
    text: 'live.path',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [865.0, 150.0, 58.0, 22.0],
  });

  root.addBox({
    id: 'obj-obs-tempo',
    maxclass: 'newobj',
    text: 'live.observer tempo',
    numinlets: 2,
    numoutlets: 2,
    patching_rect: [560.0, 185.0, 118.0, 22.0],
  });

  root.addBox({
    id: 'obj-obs-play',
    maxclass: 'newobj',
    text: 'live.observer is_playing',
    numinlets: 2,
    numoutlets: 2,
    patching_rect: [740.0, 185.0, 134.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-live-tempo',
    maxclass: 'newobj',
    text: 'prepend live_tempo',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [560.0, 220.0, 118.0, 22.0],
  });

  root.addBox({
    id: 'obj-chg-play',
    maxclass: 'newobj',
    text: 'change',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [740.0, 220.0, 50.0, 22.0],
  });

  root.addBox({
    id: 'obj-tbi-play',
    maxclass: 'newobj',
    text: 't b i',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [740.0, 250.0, 34.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-live-play',
    maxclass: 'newobj',
    text: 'prepend live_playing',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [795.0, 278.0, 122.0, 22.0],
  });

  root.addBox({
    id: 'obj-tbb-beat-reset',
    maxclass: 'newobj',
    text: 't b b',
    numinlets: 1,
    numoutlets: 2,
    patching_rect: [690.0, 280.0, 36.0, 22.0],
  });

  root.addBox({
    id: 'obj-msg-reset-beat-chg',
    maxclass: 'message',
    text: 'set -1',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [635.0, 315.0, 44.0, 22.0],
  });

  root.addBox({
    id: 'obj-plugsync',
    maxclass: 'newobj',
    text: 'plugsync~',
    numinlets: 1,
    numoutlets: 9,
    patching_rect: [690.0, 345.0, 68.0, 22.0],
  });

  root.addBox({
    id: 'obj-tick16-mul',
    maxclass: 'newobj',
    text: '* 4.',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [715.0, 390.0, 34.0, 22.0],
  });

  root.addBox({
    id: 'obj-tick16-int',
    maxclass: 'newobj',
    text: 'int',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [715.0, 435.0, 29.5, 22.0],
  });

  root.addBox({
    id: 'obj-chg-tick16',
    maxclass: 'newobj',
    text: 'change -1',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [715.0, 470.0, 64.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-live-tick16',
    maxclass: 'newobj',
    text: 'prepend live_tick16',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [715.0, 505.0, 118.0, 22.0],
  });

  // --- Shift Key Modifier Polling ---
  root.addBox({
    id: 'obj-mod-load',
    maxclass: 'newobj',
    text: 'loadmess 1',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [865.0, 345.0, 72.0, 22.0],
  });

  root.addBox({
    id: 'obj-qmetro',
    maxclass: 'newobj',
    text: 'qmetro 40',
    numinlets: 2,
    numoutlets: 1,
    patching_rect: [865.0, 380.0, 66.0, 22.0],
  });

  root.addBox({
    id: 'obj-modifiers',
    maxclass: 'newobj',
    text: 'modifiers',
    numinlets: 1,
    numoutlets: 5,
    patching_rect: [865.0, 415.0, 60.0, 22.0],
  });

  root.addBox({
    id: 'obj-chg-shift',
    maxclass: 'newobj',
    text: 'change 0',
    numinlets: 1,
    numoutlets: 3,
    patching_rect: [865.0, 450.0, 58.0, 22.0],
  });

  root.addBox({
    id: 'obj-prep-shift',
    maxclass: 'newobj',
    text: 'prepend shift',
    numinlets: 1,
    numoutlets: 1,
    patching_rect: [865.0, 485.0, 82.0, 22.0],
  });

  // --- Patchlines ---
  // Inline controls -> subpatcher
  root.addLine('obj-ui-open', 0, 'obj-open-tbb', 0);
  root.addLine('obj-open-tbb', 1, 'obj-msg-open', 0);
  root.addLine('obj-msg-open', 0, 'obj-pcontrol', 0);
  root.addLine('obj-pcontrol', 0, 'obj-sub-lattice', 0);
  root.addLine('obj-open-tbb', 0, 'obj-msg-open-lattice', 0);
  root.addLine('obj-msg-open-lattice', 0, 'obj-sub-lattice', 1);

  root.addLine('obj-ui-play', 0, 'obj-prep-play', 0);
  root.addLine('obj-prep-play', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-loop', 0, 'obj-prep-loop', 0);
  root.addLine('obj-prep-loop', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-sync', 0, 'obj-prep-sync', 0);
  root.addLine('obj-prep-sync', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-octave', 0, 'obj-prep-oct', 0);
  root.addLine('obj-prep-oct', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-velocity', 0, 'obj-prep-vel', 0);
  root.addLine('obj-prep-vel', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-transpose', 0, 'obj-prep-transpose', 0);
  root.addLine('obj-prep-transpose', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-clip-target', 0, 'obj-prep-clip-target', 0);
  root.addLine('obj-prep-clip-target', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-mute-chords', 0, 'obj-prep-mute-chords', 0);
  root.addLine('obj-prep-mute-chords', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-mute-melody', 0, 'obj-prep-mute-melody', 0);
  root.addLine('obj-prep-mute-melody', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-create-clip', 0, 'obj-msg-create-clip', 0);
  root.addLine('obj-msg-create-clip', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-panic', 0, 'obj-msg-panic', 0);
  root.addLine('obj-msg-panic', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-ui-preset', 0, 'obj-msg-preset', 0);
  root.addLine('obj-msg-preset', 0, 'obj-sub-lattice', 1);

  // Subpatcher -> main route
  root.addLine('obj-sub-lattice', 0, 'obj-main-route', 0);

  // Lossless MIDI thru & [flush] -> [pack 0 0] -> [midiformat] -> [midiout]
  root.addLine('obj-midiin', 0, 'obj-midiout', 0);
  root.addLine('obj-main-route', 0, 'obj-flush', 0);
  root.addLine('obj-main-route', 1, 'obj-panic-tb', 0);
  root.addLine('obj-panic-tb', 0, 'obj-flush', 0);
  root.addLine('obj-flush', 1, 'obj-pack', 1);
  root.addLine('obj-flush', 0, 'obj-pack', 0);
  root.addLine('obj-pack', 0, 'obj-midiformat', 0);
  root.addLine('obj-midiformat', 0, 'obj-midiout', 0);

  // LOM clip creator (queue JSON first via [t b s] right outlet, then resolve current track via [live.path])
  root.addLine('obj-main-route', 2, 'obj-clip-tbs', 0);
  root.addLine('obj-clip-tbs', 1, 'obj-prep-queue-clip', 0);
  root.addLine('obj-prep-queue-clip', 0, 'obj-lom-js', 0);
  root.addLine('obj-clip-tbs', 0, 'obj-msg-goto-track', 0);
  root.addLine('obj-msg-goto-track', 0, 'obj-path-track', 0);
  root.addLine('obj-path-track', 0, 'obj-prep-flush-clip', 0);
  root.addLine('obj-prep-flush-clip', 0, 'obj-lom-js', 0);
  root.addLine('obj-lom-js', 0, 'obj-lom-route', 0);
  root.addLine('obj-lom-route', 0, 'obj-prep-set-status', 0);
  root.addLine('obj-prep-set-status', 0, 'obj-sub-lattice', 1);

  // [pattr] persistence with echo gate
  root.addLine('obj-main-route', 3, 'obj-pattr-tbsb', 0);
  root.addLine('obj-pattr-tbsb', 2, 'obj-gate-close', 0);
  root.addLine('obj-gate-close', 0, 'obj-pattr-gate', 0);
  root.addLine('obj-pattr-tbsb', 1, 'obj-pattr', 0);
  root.addLine('obj-pattr-tbsb', 0, 'obj-gate-open', 0);
  root.addLine('obj-gate-open', 0, 'obj-pattr-gate', 0);
  root.addLine('obj-pattr', 0, 'obj-pattr-gate', 1);
  root.addLine('obj-pattr-gate', 0, 'obj-prep-restore', 0);
  root.addLine('obj-prep-restore', 0, 'obj-sub-lattice', 1);

  // Status, BPM, UI controls, standalone metro
  root.addLine('obj-main-route', 4, 'obj-prep-status-ui', 0);
  root.addLine('obj-prep-status-ui', 0, 'obj-ui-status', 0);
  root.addLine('obj-main-route', 5, 'obj-prep-bpm-ui', 0);
  root.addLine('obj-prep-bpm-ui', 0, 'obj-ui-bpm', 0);
  root.addLine('obj-main-route', 6, 'obj-ui-loop', 0);
  root.addLine('obj-main-route', 7, 'obj-ui-sync', 0);
  root.addLine('obj-main-route', 8, 'obj-ui-play', 0);
  root.addLine('obj-main-route', 9, 'obj-ui-octave', 0);
  root.addLine('obj-main-route', 10, 'obj-ui-velocity', 0);
  root.addLine('obj-main-route', 11, 'obj-ui-chord', 0);
  root.addLine('obj-main-route', 12, 'obj-ui-transpose', 0);
  root.addLine('obj-main-route', 13, 'obj-ui-clip-target', 0);
  root.addLine('obj-main-route', 14, 'obj-ui-mute-chords', 0);
  root.addLine('obj-main-route', 15, 'obj-ui-mute-melody', 0);
  root.addLine('obj-main-route', 16, 'obj-metro', 1);
  root.addLine('obj-main-route', 17, 'obj-metro', 0);
  root.addLine('obj-metro', 0, 'obj-msg-tick16-step', 0);
  root.addLine('obj-msg-tick16-step', 0, 'obj-sub-lattice', 1);

  // Live tempo & transport sync
  root.addLine('obj-thisdevice', 0, 'obj-live-defer', 0);
  root.addLine('obj-live-defer', 0, 'obj-live-tbb', 0);
  root.addLine('obj-live-tbb', 1, 'obj-msg-prop-tempo', 0);
  root.addLine('obj-live-tbb', 1, 'obj-msg-prop-play', 0);
  root.addLine('obj-msg-prop-tempo', 0, 'obj-obs-tempo', 0);
  root.addLine('obj-msg-prop-play', 0, 'obj-obs-play', 0);
  root.addLine('obj-live-tbb', 0, 'obj-msg-path-tempo', 0);
  root.addLine('obj-live-tbb', 0, 'obj-msg-path-play', 0);
  root.addLine('obj-msg-path-tempo', 0, 'obj-path-tempo', 0);
  root.addLine('obj-msg-path-play', 0, 'obj-path-play', 0);
  root.addLine('obj-path-tempo', 0, 'obj-obs-tempo', 1);
  root.addLine('obj-path-play', 0, 'obj-obs-play', 1);
  root.addLine('obj-obs-tempo', 0, 'obj-prep-live-tempo', 0);
  root.addLine('obj-prep-live-tempo', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-obs-play', 0, 'obj-chg-play', 0);
  root.addLine('obj-chg-play', 0, 'obj-tbi-play', 0);
  root.addLine('obj-tbi-play', 1, 'obj-prep-live-play', 0);
  root.addLine('obj-prep-live-play', 0, 'obj-sub-lattice', 1);
  root.addLine('obj-tbi-play', 0, 'obj-tbb-beat-reset', 0);
  root.addLine('obj-tbb-beat-reset', 1, 'obj-msg-reset-beat-chg', 0);
  root.addLine('obj-msg-reset-beat-chg', 0, 'obj-chg-tick16', 0);
  root.addLine('obj-tbb-beat-reset', 0, 'obj-plugsync', 0);
  root.addLine('obj-plugsync', 6, 'obj-tick16-mul', 0);
  root.addLine('obj-tick16-mul', 0, 'obj-tick16-int', 0);
  root.addLine('obj-tick16-int', 0, 'obj-chg-tick16', 0);
  root.addLine('obj-chg-tick16', 0, 'obj-prep-live-tick16', 0);
  root.addLine('obj-prep-live-tick16', 0, 'obj-sub-lattice', 1);

  // Shift modifier polling
  root.addLine('obj-mod-load', 0, 'obj-qmetro', 0);
  root.addLine('obj-qmetro', 0, 'obj-modifiers', 0);
  root.addLine('obj-modifiers', 0, 'obj-chg-shift', 0);
  root.addLine('obj-chg-shift', 0, 'obj-prep-shift', 0);
  root.addLine('obj-prep-shift', 0, 'obj-sub-lattice', 1);

  return {
    patcher: {
      fileversion: 1,
      appversion: {
        major: 8,
        minor: 6,
        revision: 0,
        architecture: 'x64',
        modernui: 1,
      },
      classnamespace: 'box',
      rect: [100.0, 100.0, 960.0, 680.0],
      bglocked: 0,
      openinpresentation: 1,
      default_fontsize: 12.0,
      default_fontface: 0,
      default_fontname: 'Arial',
      gridonopen: 1,
      gridsize: [15.0, 15.0],
      gridsnaponopen: 1,
      objectsnaponopen: 1,
      statusbarvisible: 2,
      toolbarvisible: 1,
      lefttoolbarpinned: 0,
      toptoolbarpinned: 0,
      righttoolbarpinned: 0,
      bottomtoolbarpinned: 0,
      toolbars_unpinned_last_save: 0,
      tallnewobj: 0,
      boxanimatetime: 200,
      enablehscroll: 1,
      enablevscroll: 1,
      devicewidth: 480.0,
      description: 'Tonnetz Studio interactive harmonic lattice & melody MIDI effect for Ableton Live 12',
      digest: 'Interactive Tonnetz harmonic lattice, key transpose, melody roll, and clip creator',
      tags: 'MIDI Tonnetz Chords Melody Transpose Ableton Live',
      style: '',
      subpatcher_template: '',
      assistshowspatchername: 0,
      boxes: root.boxes,
      lines: root.lines,
      parameters: {
        'obj-pattr': ['Tonnetz State', 'TonnetzState', 0],
        'obj-ui-bpm': ['BPM Display', 'BPM', 0],
        'obj-ui-clip-target': ['Clip Target', 'ClipTarget', 0],
        'obj-ui-loop': ['Loop', 'Loop', 0],
        'obj-ui-mute-chords': ['Mute Chords', 'MuteChd', 0],
        'obj-ui-mute-melody': ['Mute Melody', 'MuteMel', 0],
        'obj-ui-octave': ['Octave', 'Octave', 0],
        'obj-ui-play': ['Play', 'Play', 0],
        'obj-ui-sync': ['Sync', 'Sync', 0],
        'obj-ui-transpose': ['Key Transpose', 'Key', 0],
        'obj-ui-velocity': ['Velocity', 'Vel', 0],
      },
      dependency_cache: [
        {
          name: 'tonnetz-ui.js',
          bootpath: '.',
          type: 'TEXT',
          implicit: 1,
        },
        {
          name: 'tonnetz-lom.js',
          bootpath: '.',
          type: 'TEXT',
          implicit: 1,
        },
      ],
      autosave: 0,
    },
  };
}

/**
 * Serializes a Max patcher JSON object into a reproducible Max for Live MIDI Effect
 * `.amxd` RIFF binary (`ampf` / `mmmm` + `meta` = 7 + `ptch` + UTF-8 JSON).
 */
export function buildAmxdBuffer(patcherJson) {
  if (!patcherJson || typeof patcherJson !== 'object' || !patcherJson.patcher) {
    throw new Error('patcherJson must contain a root patcher object.');
  }
  const jsonText = `${JSON.stringify(patcherJson, null, 2)}\n`;
  const jsonBuffer = Buffer.from(jsonText, 'utf8');

  const header = Buffer.alloc(32);
  header.write('ampf', 0, 'ascii');
  header.writeUInt32LE(4, 4);
  header.write('mmmm', 8, 'ascii');

  header.write('meta', 12, 'ascii');
  header.writeUInt32LE(4, 16);
  header.writeUInt32LE(7, 20);

  header.write('ptch', 24, 'ascii');
  header.writeUInt32LE(jsonBuffer.length, 28);

  return Buffer.concat([header, jsonBuffer]);
}

/**
 * Parses and verifies a binary `.amxd` buffer, validating RIFF chunks, exact
 * payload byte length, and UTF-8 JSON patcher decoding.
 */
export function parseAmxdBuffer(buffer) {
  const buf = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (buf.length < 32) {
    throw new Error(`Invalid .amxd buffer: length ${buf.length} is smaller than 32-byte RIFF header.`);
  }

  const ampfMagic = buf.subarray(0, 4).toString('ascii');
  if (ampfMagic !== 'ampf') {
    throw new Error(`Invalid .amxd header: expected "ampf", got "${ampfMagic}".`);
  }
  const ampfLen = buf.readUInt32LE(4);
  if (ampfLen !== 4) {
    throw new Error(`Invalid .amxd ampf chunk length: expected 4, got ${ampfLen}.`);
  }
  const deviceType = buf.subarray(8, 12).toString('ascii');
  if (deviceType !== 'mmmm') {
    throw new Error(`Unsupported .amxd device type: expected "mmmm", got "${deviceType}".`);
  }

  const metaMagic = buf.subarray(12, 16).toString('ascii');
  if (metaMagic !== 'meta') {
    throw new Error(`Invalid .amxd meta chunk: expected "meta", got "${metaMagic}".`);
  }
  const metaLen = buf.readUInt32LE(16);
  if (metaLen !== 4) {
    throw new Error(`Invalid .amxd meta chunk length: expected 4, got ${metaLen}.`);
  }
  const metaVersion = buf.readUInt32LE(20);
  if (metaVersion !== 7) {
    throw new Error(`Unsupported .amxd meta version: expected 7, got ${metaVersion}.`);
  }

  const ptchMagic = buf.subarray(24, 28).toString('ascii');
  if (ptchMagic !== 'ptch') {
    throw new Error(`Invalid .amxd ptch chunk: expected "ptch", got "${ptchMagic}".`);
  }
  const ptchLength = buf.readUInt32LE(28);
  const actualLength = buf.length - 32;
  if (ptchLength !== actualLength) {
    throw new Error(
      `Corrupt .amxd ptch length: header declares ${ptchLength} bytes, actual payload is ${actualLength} bytes.`
    );
  }

  const jsonText = buf.subarray(32).toString('utf8');
  let patcherJson;
  try {
    patcherJson = JSON.parse(jsonText);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new Error(`Invalid .amxd JSON payload: ${detail}`);
  }

  if (!patcherJson || typeof patcherJson !== 'object' || !patcherJson.patcher) {
    throw new Error('Parsed .amxd JSON is missing the root "patcher" object.');
  }

  return {
    deviceType,
    metaVersion,
    ptchLength,
    patcherJson,
  };
}

function validatePatcherScope(body, scopeLabel, isRoot, errors) {
  if (!body || typeof body !== 'object') {
    errors.push(`${scopeLabel}: patcher body must be an object.`);
    return;
  }
  if (!Array.isArray(body.boxes) || body.boxes.length === 0) {
    errors.push(`${scopeLabel}: boxes must be a non-empty array.`);
    return;
  }
  if (!Array.isArray(body.lines)) {
    errors.push(`${scopeLabel}: lines must be an array.`);
    return;
  }

  const boxById = new Map();
  let presentationCount = 0;

  for (let i = 0; i < body.boxes.length; i++) {
    const entry = body.boxes[i];
    if (!entry || typeof entry !== 'object' || !entry.box || typeof entry.box !== 'object') {
      errors.push(`${scopeLabel}: boxes[${i}] is missing "box" object.`);
      continue;
    }
    const b = entry.box;
    if (typeof b.id !== 'string' || b.id.trim().length === 0) {
      errors.push(`${scopeLabel}: boxes[${i}] has missing/empty id.`);
      continue;
    }
    if (boxById.has(b.id)) {
      errors.push(`${scopeLabel}: duplicate box id "${b.id}".`);
      continue;
    }
    if (!Number.isInteger(b.numinlets) || b.numinlets < 0) {
      errors.push(`${scopeLabel}: box "${b.id}" has invalid numinlets (${String(b.numinlets)}).`);
    }
    if (!Number.isInteger(b.numoutlets) || b.numoutlets < 0) {
      errors.push(`${scopeLabel}: box "${b.id}" has invalid numoutlets (${String(b.numoutlets)}).`);
    }
    boxById.set(b.id, b);

    if (b.presentation === 1) {
      presentationCount += 1;
      const rect = b.presentation_rect;
      if (
        !Array.isArray(rect) ||
        rect.length !== 4 ||
        rect.some((n) => typeof n !== 'number' || !Number.isFinite(n))
      ) {
        errors.push(`${scopeLabel}: presentation box "${b.id}" has invalid presentation_rect.`);
      } else {
        const [x, y, w, h] = rect;
        if (w <= 0 || h <= 0 || x < 0 || y < 0) {
          errors.push(
            `${scopeLabel}: presentation box "${b.id}" has non-positive or negative bounds [${rect.join(', ')}].`
          );
        }
        if (isRoot && (x + w > PRESENTATION_MAX_WIDTH || y + h > PRESENTATION_MAX_HEIGHT)) {
          errors.push(
            `${scopeLabel}: presentation box "${b.id}" exceeds ${PRESENTATION_MAX_WIDTH}x${PRESENTATION_MAX_HEIGHT} (${x + w}x${y + h}).`
          );
        }
      }
    }

    if (b.patcher) {
      const subLabel = `${scopeLabel} -> ${b.id}`;
      validatePatcherScope(b.patcher, subLabel, false, errors);
      if (Array.isArray(b.patcher.boxes)) {
        let subInlets = 0;
        let subOutlets = 0;
        for (let k = 0; k < b.patcher.boxes.length; k++) {
          const child = b.patcher.boxes[k]?.box;
          if (child?.maxclass === 'inlet') subInlets += 1;
          if (child?.maxclass === 'outlet') subOutlets += 1;
        }
        if (subInlets !== b.numinlets) {
          errors.push(
            `${subLabel}: subpatcher has ${subInlets} [inlet] objects, parent box declares numinlets=${b.numinlets}.`
          );
        }
        if (subOutlets !== b.numoutlets) {
          errors.push(
            `${subLabel}: subpatcher has ${subOutlets} [outlet] objects, parent box declares numoutlets=${b.numoutlets}.`
          );
        }
      }
    }
  }

  if (isRoot && presentationCount === 0) {
    errors.push(`${scopeLabel}: root patcher must contain presentation controls.`);
  }

  for (let i = 0; i < body.lines.length; i++) {
    const lineEntry = body.lines[i];
    const pl = lineEntry?.patchline;
    if (!pl || !Array.isArray(pl.source) || !Array.isArray(pl.destination)) {
      errors.push(`${scopeLabel}: lines[${i}] is missing valid patchline source/destination.`);
      continue;
    }
    if (pl.source.length < 2 || pl.destination.length < 2) {
      errors.push(`${scopeLabel}: lines[${i}] source/destination must have [id, port].`);
      continue;
    }

    const [srcId, srcPort] = pl.source;
    const [dstId, dstPort] = pl.destination;
    const srcBox = typeof srcId === 'string' ? boxById.get(srcId) : undefined;
    const dstBox = typeof dstId === 'string' ? boxById.get(dstId) : undefined;

    if (!srcBox) {
      errors.push(`${scopeLabel}: lines[${i}] references missing source box "${String(srcId)}".`);
    } else if (!Number.isInteger(srcPort) || srcPort < 0 || srcPort >= srcBox.numoutlets) {
      errors.push(
        `${scopeLabel}: lines[${i}] source outlet ${String(srcPort)} out of bounds for "${srcId}" (numoutlets=${srcBox.numoutlets}).`
      );
    }

    if (!dstBox) {
      errors.push(`${scopeLabel}: lines[${i}] references missing destination box "${String(dstId)}".`);
    } else if (!Number.isInteger(dstPort) || dstPort < 0 || dstPort >= dstBox.numinlets) {
      errors.push(
        `${scopeLabel}: lines[${i}] destination inlet ${String(dstPort)} out of bounds for "${dstId}" (numinlets=${dstBox.numinlets}).`
      );
    }

    if (typeof srcId === 'string' && srcId === dstId) {
      errors.push(`${scopeLabel}: lines[${i}] contains illegal direct self-loop on "${srcId}".`);
    }
  }
}

/**
 * Validates structural Max patcher integrity recursively across root and subpatchers:
 * every box ID, inlet/outlet index bound on every patchline, subpatcher port parity,
 * and 480x169 root presentation bounding constraints.
 */
export function validatePatcherIntegrity(patcherJson) {
  const errors = [];
  if (!patcherJson || typeof patcherJson !== 'object' || !patcherJson.patcher) {
    return { ok: false, errors: ['Missing root "patcher" object.'] };
  }

  validatePatcherScope(patcherJson.patcher, 'root', true, errors);
  return {
    ok: errors.length === 0,
    errors,
  };
}
