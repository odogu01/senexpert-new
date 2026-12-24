// @ts-nocheck
import { BaseRepository } from './BaseRepository';
import { yearScope } from '@/lib/inventoryYear';

export class ToolRequestRepository extends BaseRepository<any> {
  constructor() {
    super('tool_requests');
  }

  /**
   * Find by ID, resolving requester_name from the profiles collection.
   */
  async findById(id: string): Promise<any> {
    const mongodb = await this.getMongoDb();
    let oid: any;
    try { oid = new mongodb.ObjectId(id); } catch { return null; }
    const docs = await this.aggregate([
      { $match: { _id: oid } },
      {
        $lookup: {
          from: 'profiles',
          let: { requesterIdString: '$requested_by' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $ne: ['$$requesterIdString', ''] },
                    { $eq: [{ $toString: '$_id' }, '$$requesterIdString'] }
                  ]
                }
              }
            }
          ],
          as: 'requesterProfile',
        },
      },
      {
        $addFields: {
          requester_name: {
            $let: {
              vars: { arr: '$requesterProfile' },
              in: {
                $cond: [
                  { $gt: [{ $size: '$$arr' }, 0] },
                  { $arrayElemAt: ['$$arr.full_name', 0] },
                  null,
                ],
              },
            },
          },
        },
      },
      { $project: { requesterProfile: 0 } },
      // Resolve tool-level details for each item (W/O, Material No, Part Number)
      {
        $lookup: {
          from: 'tools',
          let: { toolIdStrings: '$items.tool_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $in: [{ $toString: '$_id' }, { $ifNull: ['$$toolIdStrings', []] }]
                }
              }
            }
          ],
          as: 'itemToolDetails',
        },
      },
      {
        $addFields: {
          items: {
            $map: {
              input: { $ifNull: ['$items', []] },
              as: 'item',
              in: {
                $mergeObjects: [
                  '$$item',
                  {
                    $let: {
                      vars: {
                        matchedTool: {
                          $arrayElemAt: [
                            { $filter: { input: '$itemToolDetails', as: 'td', cond: { $eq: [{ $toString: '$$td._id' }, '$$item.tool_id'] } } },
                            0,
                          ],
                        },
                      },
                      in: {
                        tool_name: { $ifNull: ['$$item.tool_name', '$$matchedTool.name'] },
                        size_thread: { $ifNull: ['$$item.size_thread', '$$matchedTool.size_thread'] },
                        material: { $ifNull: ['$$item.material', '$$matchedTool.material'] },
                        model: { $ifNull: ['$$item.model', '$$matchedTool.model'] },
                        work_order_number: { $ifNull: ['$$item.work_order_number', '$$matchedTool.work_order_number'] },
                        material_no: { $ifNull: ['$$item.material_no', '$$matchedTool.material_no'] },
                        part_number: { $ifNull: ['$$item.part_number', '$$matchedTool.part_number'] },
                      },
                    },
                  },
                ],
              },
            },
          },
        },
      },
      { $project: { itemToolDetails: 0 } },
    ]);
    return docs.length > 0 ? this.toApp(docs[0]) : null;
  }

  /**
   * Fetch tool requests with an optional status / movement_type filter.
   * Joins the `tools` collection via $lookup to resolve tool_name.
   */
  async findAllFiltered(filters?: { status?: string; movement_type?: string; requested_by?: string; inventory_year?: number }) {
    const matchStage: Record<string, any> = {};
    if (filters?.status) matchStage.status = filters.status;
    if (filters?.movement_type) matchStage.movement_type = filters.movement_type;
    if (filters?.requested_by) matchStage.requested_by = filters.requested_by;
    if (filters?.inventory_year) Object.assign(matchStage, yearScope(filters.inventory_year));

    const pipeline: Record<string, any>[] = [
      ...(Object.keys(matchStage).length > 0 ? [{ $match: matchStage }] : []),
      {
        $lookup: {
          from: 'tools',
          let: { toolIdString: '$tool_id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $ne: ['$$toolIdString', ''] },
                    { $eq: [{ $toString: '$_id' }, '$$toolIdString'] }
                  ]
                }
              }
            }
          ],
          as: 'toolDetails',
        },
      },
      {
        $addFields: {
          tool_name: {
            $let: {
              vars: { arr: '$toolDetails' },
              in: {
                $cond: [
                  { $gt: [{ $size: '$$arr' }, 0] },
                  { $arrayElemAt: ['$$arr.name', 0] },
                  null,
                ],
              },
            },
          },
        },
      },
      {
        $lookup: {
          from: 'profiles',
          let: { requesterIdString: '$requested_by' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $and: [
                    { $ne: ['$$requesterIdString', ''] },
                    { $eq: [{ $toString: '$_id' }, '$$requesterIdString'] }
                  ]
                }
              }
            }
          ],
          as: 'requesterProfile',
        },
      },
      {
        $addFields: {
          requester_name: {
            $let: {
              vars: { arr: '$requesterProfile' },
              in: {
                $cond: [
                  { $gt: [{ $size: '$$arr' }, 0] },
                  { $arrayElemAt: ['$$arr.full_name', 0] },
                  null,
                ],
              },
            },
          },
        },
      },
      { $project: { toolDetails: 0, requesterProfile: 0 } },
      { $sort: { created_at: -1 } },
    ];

    const docs = await this.aggregate(pipeline);
    return this.toAppList(docs);
  }

  /**
   * Find the last document that has a ref_number (for sequential generation).
   */
  async findLastWithRef(): Promise<any | null> {
    const docs = await this.aggregate([
      { $match: { ref_number: { $exists: true, $ne: '' } } },
      { $sort: { ref_number: -1 } },
      { $limit: 1 },
    ]);
    return docs.length > 0 ? this.toApp(docs[0]) : null;
  }
}
